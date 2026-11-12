const MAX_RECIPIENTS_PER_REQUEST = 10
const MAX_BATCHES = 10000
const IPROG_SMS_ENDPOINT = 'https://www.iprogsms.com/api/v1/sms_messages'

function jsonResponse(body, status, origin) {
  const headers = {
    'Content-Type': 'application/json',
    'Cache-Control': 'no-store',
  }
  if (origin) {
    headers['Access-Control-Allow-Origin'] = origin
    headers['Access-Control-Allow-Methods'] = 'POST, OPTIONS'
    headers['Access-Control-Allow-Headers'] = 'Authorization, Content-Type'
    headers.Vary = 'Origin'
  }
  return new Response(status === 204 ? null : JSON.stringify(body), { status, headers })
}

function normalizeBarangay(value) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/\bbrgy\.?\b/g, 'barangay')
    .replace(/\s+/g, ' ')
}

function normalizePhone(value) {
  let phone = String(value || '').replace(/[\s()-]/g, '')
  if (/^09\d{9}$/.test(phone)) phone = `+63${phone.slice(1)}`
  else if (/^639\d{9}$/.test(phone)) phone = `+${phone}`
  return /^\+639\d{9}$/.test(phone) ? phone.slice(1) : ''
}

function stringField(fields, name) {
  return fields?.[name]?.stringValue || ''
}

function integerField(fields, name) {
  return Number(fields?.[name]?.integerValue || 0)
}

function safeProviderResponse(response, token) {
  const secret = typeof token === 'string' && token ? token : null
  const safeResponse = {}
  for (const [key, value] of Object.entries(response || {})) {
    if (/token|secret|authorization/i.test(key)) continue
    if (typeof value === 'string') {
      safeResponse[key] = (secret ? value.replaceAll(secret, '[REDACTED]') : value).slice(0, 1000)
    } else if (typeof value === 'number' || typeof value === 'boolean' || value === null) {
      safeResponse[key] = value
    }
  }
  return safeResponse
}

function safeProviderMessage(value, token) {
  const message = String(value || '')
  const secret = typeof token === 'string' && token ? token : null
  return (secret ? message.replaceAll(secret, '[REDACTED]') : message).slice(0, 500)
}

function serializeProviderResponse(response) {
  const serialized = JSON.stringify(response || {})
  if (serialized.length <= 1500) return serialized
  return JSON.stringify({
    ...(response?.status !== undefined ? { status: response.status } : {}),
    ...(response?.message_id !== undefined ? { message_id: String(response.message_id).slice(0, 200) } : {}),
    ...(response?.message !== undefined ? { message: String(response.message).slice(0, 800) } : {}),
    truncated: true,
  })
}

function announcementFields(announcement) {
  return {
    smsDelivery: {
      mapValue: {
        fields: {
          status: { stringValue: announcement.status },
          provider: { stringValue: 'iprogsms' },
          recipientCount: { integerValue: String(announcement.recipientCount) },
          acceptedCount: { integerValue: String(announcement.acceptedCount) },
          queuedCount: { integerValue: String(announcement.queuedCount) },
          failedCount: { integerValue: String(announcement.failedCount) },
          missingPhoneCount: { integerValue: String(announcement.missingPhoneCount) },
          duplicatePhoneCount: { integerValue: String(announcement.duplicatePhoneCount) },
          nextBatchIndex: { integerValue: String(announcement.nextBatchIndex) },
          totalBatches: { integerValue: String(announcement.totalBatches) },
          currentBatchIndex: { integerValue: String(announcement.currentBatchIndex) },
          ...(announcement.errorSummary
            ? { errorSummary: { stringValue: announcement.errorSummary.slice(0, 500) } }
            : {}),
        },
      },
    },
    smsDeliveryUpdatedAt: { timestampValue: new Date().toISOString() },
  }
}

async function firestoreRequest(url, token, options = {}) {
  const { operation = 'Firestore request', ...requestOptions } = options
  const response = await fetch(url, {
    ...requestOptions,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(requestOptions.body ? { 'Content-Type': 'application/json' } : {}),
      ...requestOptions.headers,
    },
  })
  if (!response.ok) {
    throw new Error(`${operation} failed with HTTP ${response.status}.`)
  }
  return response.status === 204 ? null : response.json()
}

async function authenticateUser(token, env) {
  const response = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(env.FIREBASE_API_KEY)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken: token }),
    },
  )
  if (!response.ok) {
    const error = new Error('Firebase authentication failed.')
    error.code = 'INVALID_FIREBASE_TOKEN'
    throw error
  }
  const result = await response.json()
  const user = result.users?.[0]
  if (!user?.localId || user.disabled) {
    const error = new Error('Firebase authentication failed.')
    error.code = 'INVALID_FIREBASE_TOKEN'
    throw error
  }
  return user.localId
}

function documentName(env, collection, documentId) {
  return `projects/${encodeURIComponent(env.FIREBASE_PROJECT_ID)}/databases/(default)/documents/${collection}/${encodeURIComponent(documentId)}`
}

function documentUrl(env, collection, documentId) {
  return `https://firestore.googleapis.com/v1/${documentName(env, collection, documentId)}`
}

async function readAnnouncement(env, token, announcementId) {
  return firestoreRequest(documentUrl(env, 'announcements', announcementId), token, {
    operation: 'Loading the alert',
  })
}

async function readProfiles(env, token, profileIds, senderUid) {
  const documentNames = [...new Set([senderUid, ...profileIds])]
    .map((uid) => documentName(env, 'users', uid))
  const response = await fetch(
    `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(env.FIREBASE_PROJECT_ID)}/databases/(default)/documents:batchGet`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ documents: documentNames }),
    },
  )
  if (!response.ok) throw new Error(`Firestore returned HTTP ${response.status} while loading user profiles.`)
  const responseText = await response.text()
  let rows
  try {
    rows = JSON.parse(responseText)
  } catch {
    rows = responseText.split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line))
  }
  if (!Array.isArray(rows)) rows = [rows]
  const profiles = new Map()
  for (const result of rows) {
    if (result.found) {
      const uid = result.found.name.split('/').pop()
      profiles.set(uid, result.found)
    }
  }
  return profiles
}

async function updateAnnouncement(env, token, announcementId, updateTime, delivery) {
  const url = new URL(documentUrl(env, 'announcements', announcementId))
  url.searchParams.append('updateMask.fieldPaths', 'smsDelivery')
  url.searchParams.append('updateMask.fieldPaths', 'smsDeliveryUpdatedAt')
  if (updateTime) url.searchParams.set('currentDocument.updateTime', updateTime)
  return firestoreRequest(url, token, {
    method: 'PATCH',
    body: JSON.stringify({ fields: announcementFields(delivery) }),
    operation: 'Saving the alert delivery summary',
  })
}

async function sendIprogSms(env, phone, message) {
  if (!env.IPROG_SMS_API_TOKEN) {
    const error = new Error('IPROG_SMS_API_TOKEN is not configured in Cloudflare Workers.')
    error.category = 'missing_api_token'
    throw error
  }
  const response = await fetch(IPROG_SMS_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      api_token: env.IPROG_SMS_API_TOKEN,
      phone_number: phone,
      message,
    }),
  })
  const responseText = await response.text()
  let providerResponse
  try {
    providerResponse = JSON.parse(responseText)
  } catch {
    providerResponse = { message: responseText.slice(0, 1000) }
  }

  providerResponse = safeProviderResponse(providerResponse, env.IPROG_SMS_API_TOKEN)
  const statusText = String(providerResponse.status ?? '')
  const messageText = String(providerResponse.message || '')
  if (!response.ok || providerResponse.status !== 200) {
    const errorText = safeProviderMessage(messageText || `IPROG SMS returned HTTP ${response.status}.`, env.IPROG_SMS_API_TOKEN)
    const lowerError = errorText.toLowerCase()
    const category = /credit|balance/.test(lowerError)
      ? 'insufficient_credits'
      : /phone|mobile|number/.test(lowerError)
        ? 'invalid_mobile_number'
        : response.status === 401 || /invalid.*token|token.*invalid|unauthorized/.test(lowerError)
          ? 'invalid_api_token'
          : response.status === 403
            ? 'account_verification_or_template_approval_required'
            : response.status === 429
              ? 'rate_limited'
              : 'provider_rejected'
    const error = new Error(errorText)
    error.category = category
    error.providerStatus = statusText
    error.providerResponse = providerResponse
    throw error
  }

  return {
    status: 'queued',
    providerMessageId: typeof providerResponse.message_id === 'string' ? providerResponse.message_id : '',
    providerStatus: statusText,
    providerMessage: safeProviderMessage(messageText, env.IPROG_SMS_API_TOKEN),
    providerResponse,
  }
}

function logDocumentUrl(env, announcementId, recipientUid) {
  return `${documentUrl(env, 'announcements', announcementId)}/smsDeliveryLogs/${encodeURIComponent(recipientUid)}`
}

function smsLogFields(entry) {
  return {
    provider: { stringValue: 'iprogsms' },
    recipientUid: { stringValue: entry.recipientUid },
    phoneNumber: { stringValue: entry.phoneNumber },
    status: { stringValue: entry.status },
    providerMessageId: { stringValue: String(entry.providerMessageId || '').slice(0, 200) },
    providerStatus: { stringValue: String(entry.providerStatus || '').slice(0, 40) },
    providerMessage: { stringValue: String(entry.providerMessage || '').slice(0, 500) },
    providerResponse: { stringValue: serializeProviderResponse(entry.providerResponse) },
    errorCode: { stringValue: entry.errorCode || '' },
    createdAt: { timestampValue: entry.createdAt || new Date().toISOString() },
    updatedAt: { timestampValue: new Date().toISOString() },
  }
}

async function createSmsLog(env, token, announcementId, entry) {
  const url = new URL(logDocumentUrl(env, announcementId, entry.recipientUid))
  url.searchParams.set('currentDocument.exists', 'false')
  return firestoreRequest(url, token, {
    method: 'PATCH',
    body: JSON.stringify({ fields: smsLogFields(entry) }),
    operation: 'Creating the recipient SMS log',
  })
}

async function updateSmsLog(env, token, announcementId, entry) {
  return firestoreRequest(logDocumentUrl(env, announcementId, entry.recipientUid), token, {
    method: 'PATCH',
    body: JSON.stringify({ fields: smsLogFields(entry) }),
    operation: 'Updating the recipient SMS log',
  })
}

function responseDelivery(fields) {
  const delivery = fields?.smsDelivery?.mapValue?.fields
  if (!delivery) return null
  return {
    status: stringField(delivery, 'status'),
    recipientCount: integerField(delivery, 'recipientCount'),
    acceptedCount: integerField(delivery, 'acceptedCount'),
    queuedCount: integerField(delivery, 'queuedCount'),
    failedCount: integerField(delivery, 'failedCount'),
    missingPhoneCount: integerField(delivery, 'missingPhoneCount'),
    duplicatePhoneCount: integerField(delivery, 'duplicatePhoneCount'),
    nextBatchIndex: integerField(delivery, 'nextBatchIndex'),
    totalBatches: integerField(delivery, 'totalBatches'),
  }
}

async function handleSendAlert(request, env) {
  const authorization = request.headers.get('Authorization') || ''
  const tokenMatch = authorization.match(/^Bearer (.+)$/)
  if (!tokenMatch) return { status: 401, body: { error: 'Sign in before sending an SMS alert.' } }

  let payload
  try {
    payload = await request.json()
  } catch {
    return { status: 400, body: { error: 'The SMS alert request must contain valid JSON.' } }
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return { status: 400, body: { error: 'The SMS alert request is invalid.' } }
  }
  const announcementId = String(payload.announcementId || '')
  const recipientUids = Array.isArray(payload.recipientUids) ? payload.recipientUids : []
  const batchIndex = Number(payload.batchIndex)
  const totalBatches = Number(payload.totalBatches)
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(announcementId) ||
    !Number.isInteger(batchIndex) || batchIndex < 0 ||
    !Number.isInteger(totalBatches) || totalBatches < 1 || totalBatches > MAX_BATCHES ||
    batchIndex >= totalBatches ||
    recipientUids.length < 1 || recipientUids.length > MAX_RECIPIENTS_PER_REQUEST ||
    recipientUids.some((uid) => typeof uid !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(uid)) ||
    new Set(recipientUids).size !== recipientUids.length) {
    return { status: 400, body: { error: 'The SMS alert request is invalid.' } }
  }

  const token = tokenMatch[1]
  let senderUid
  try {
    senderUid = await authenticateUser(token, env)
  } catch (error) {
    if (error.code === 'INVALID_FIREBASE_TOKEN') {
      return { status: 401, body: { error: 'Your sign-in has expired. Sign in again before sending an SMS alert.' } }
    }
    throw error
  }
  const announcement = await readAnnouncement(env, token, announcementId)
  const announcementData = announcement.fields || {}
  const announcementValues = {
    channel: stringField(announcementData, 'channel'),
    audience: stringField(announcementData, 'audience'),
    authorUid: stringField(announcementData, 'authorUid'),
    recipientUids: announcementData.recipientUids?.arrayValue?.values?.map((value) => value.stringValue).filter(Boolean) || [],
    barangay: stringField(announcementData, 'barangay'),
    title: stringField(announcementData, 'title'),
    message: stringField(announcementData, 'message'),
  }
  if (announcementValues.channel !== 'sms' || announcementValues.authorUid !== senderUid) {
    return { status: 403, body: { error: 'You are not authorized to send this SMS alert.' } }
  }
  if (!['all', 'evacuees', 'staff', 'barangay', 'selected'].includes(announcementValues.audience)) {
    return { status: 400, body: { error: 'The alert audience is invalid.' } }
  }

  if (announcementValues.audience === 'selected') {
    const selectedBatch = announcementValues.recipientUids.slice(
      batchIndex * MAX_RECIPIENTS_PER_REQUEST,
      (batchIndex + 1) * MAX_RECIPIENTS_PER_REQUEST,
    )
    if (selectedBatch.length !== recipientUids.length ||
      selectedBatch.some((uid, index) => uid !== recipientUids[index])) {
      return { status: 403, body: { error: 'The recipients do not match the saved alert audience.' } }
    }
  }

  if (announcementValues.audience === 'selected' &&
    (announcementValues.recipientUids.length < 1 ||
      announcementValues.recipientUids.length > 1000 ||
      announcementValues.recipientUids.some((uid) => !/^[A-Za-z0-9_-]{1,128}$/.test(uid)) ||
      new Set(announcementValues.recipientUids).size !== announcementValues.recipientUids.length)) {
    return { status: 400, body: { error: 'The saved alert recipient list is invalid.' } }
  }

  const profiles = await readProfiles(env, token, recipientUids, senderUid)
  const sender = profiles.get(senderUid)
  const senderData = sender?.fields || {}
  const senderRole = stringField(senderData, 'role')
  const isAdmin = senderRole === 'admin'
  const isStaff = senderRole === 'staff'
  if ((!isAdmin && !isStaff) ||
    (isStaff && (
      !['barangay', 'selected'].includes(announcementValues.audience) ||
      normalizeBarangay(senderData.barangay?.stringValue) !== normalizeBarangay(announcementValues.barangay)
    ))) {
    return { status: 403, body: { error: 'Your account is not authorized to send alerts to this audience.' } }
  }

  const requiredRole = announcementValues.audience === 'staff' ? 'staff' : 'user'
  const recipients = []
  let missingPhoneCount = 0
  for (const uid of recipientUids) {
    const profile = profiles.get(uid)
    const fields = profile?.fields || {}
    const recipientRole = stringField(fields, 'role')
    if (announcementValues.audience === 'selected'
      ? !['user', 'staff'].includes(recipientRole)
      : recipientRole !== requiredRole) {
      return { status: 403, body: { error: 'The recipient list does not match the alert audience.' } }
    }
    if (announcementValues.audience === 'evacuees' && stringField(fields, 'status') !== 'Active') {
      return { status: 403, body: { error: 'The recipient list includes a resident who is not checked in.' } }
    }
    if (announcementValues.audience === 'barangay' &&
      normalizeBarangay(stringField(fields, 'barangay')) !== normalizeBarangay(announcementValues.barangay)) {
      return { status: 403, body: { error: 'The recipient list includes someone outside the alert barangay.' } }
    }
    if (announcementValues.audience === 'selected' && isStaff &&
      normalizeBarangay(stringField(fields, 'barangay')) !== normalizeBarangay(senderData.barangay?.stringValue)) {
      return { status: 403, body: { error: 'Staff can only select recipients in their assigned barangay.' } }
    }
    recipients.push({
      uid,
      phone: normalizePhone(stringField(fields, 'phone')),
      rawPhone: stringField(fields, 'phone'),
    })
  }

  const smsMessage = `${announcementValues.title}\n${announcementValues.message}`.trim()
  if (!announcementValues.title || !announcementValues.message || smsMessage.length > 1600) {
    return { status: 400, body: { error: 'The SMS title and message must not exceed 1,600 characters.' } }
  }

  const existingDelivery = responseDelivery(announcementData)
  if (existingDelivery) {
    if (existingDelivery.status !== 'sending') {
      return { status: 409, body: { error: 'This alert has already been processed.', delivery: existingDelivery } }
    }
    if (batchIndex < existingDelivery.nextBatchIndex) {
      return { status: 200, body: { delivery: existingDelivery } }
    }
    if (batchIndex > existingDelivery.nextBatchIndex ||
      announcementData.smsDelivery?.mapValue?.fields?.currentBatchIndex?.integerValue === String(batchIndex)) {
      return { status: 409, body: { error: 'An SMS batch is already being processed. Wait before retrying.' } }
    }
  } else if (batchIndex !== 0) {
    return { status: 409, body: { error: 'The first SMS batch must be sent first.' } }
  }

  const previous = existingDelivery || {
    status: 'sending',
    recipientCount: 0,
    acceptedCount: 0,
    failedCount: 0,
    queuedCount: 0,
    missingPhoneCount: 0,
    duplicatePhoneCount: 0,
    nextBatchIndex: 0,
    totalBatches,
  }
  if (existingDelivery && existingDelivery.totalBatches !== totalBatches) {
    return { status: 409, body: { error: 'The SMS batch count changed. This alert cannot be resumed.' } }
  }

  const claimedDelivery = {
    ...previous,
    status: 'sending',
    currentBatchIndex: batchIndex,
  }
  let claim
  try {
    claim = await updateAnnouncement(env, token, announcementId, announcement.updateTime, claimedDelivery)
  } catch (error) {
    if (error.message.includes('HTTP 409')) {
      return { status: 409, body: { error: 'Another request is processing this alert. Wait before retrying.' } }
    }
    throw error
  }

  let acceptedCount = 0
  let failedCount = 0
  let queuedCount = 0
  const persistenceWarnings = []
  const failures = []
  const seenPhones = new Set()
  let duplicatePhoneCount = 0
  for (const recipient of recipients) {
    if (!recipient.phone) {
      missingPhoneCount += 1
      failedCount += 1
      const log = {
        recipientUid: recipient.uid,
        phoneNumber: recipient.rawPhone,
        status: 'failed',
        providerMessage: 'Invalid Philippine mobile number.',
        errorCode: 'invalid_mobile_number',
      }
      try {
        await createSmsLog(env, token, announcementId, log)
      } catch (error) {
        if (error.message.includes('HTTP 409')) continue
        throw error
      }
      continue
    }
    if (seenPhones.has(recipient.phone)) {
      duplicatePhoneCount += 1
      continue
    }
    seenPhones.add(recipient.phone)

    const log = {
      recipientUid: recipient.uid,
      phoneNumber: recipient.phone,
      status: 'sending',
      providerMessageId: '',
      providerResponse: {},
    }
    try {
      await createSmsLog(env, token, announcementId, log)
    } catch (error) {
      if (error.message.includes('HTTP 409')) {
        continue
      }
      throw error
    }

    let result
    try {
      result = await sendIprogSms(env, recipient.phone, smsMessage)
    } catch (error) {
      const failedLog = {
        ...log,
        status: 'failed',
        providerStatus: error.providerStatus || '',
        providerMessage: error.message,
        providerResponse: error.providerResponse || {},
        errorCode: error.category || 'provider_connection_error',
      }
      await updateSmsLog(env, token, announcementId, failedLog)
      failedCount += 1
      failures.push(`${error.category || 'provider_connection_error'}: ${error.message}`)
      continue
    }

    const queuedLog = { ...log, ...result, status: 'queued' }
    acceptedCount += 1
    queuedCount += 1
    try {
      await updateSmsLog(env, token, announcementId, queuedLog)
    } catch (error) {
      persistenceWarnings.push(error.message)
    }
  }

  const nextBatchIndex = batchIndex + 1
  const hasMoreBatches = nextBatchIndex < totalBatches
  const totalAccepted = previous.acceptedCount + acceptedCount
  const totalFailed = previous.failedCount + failedCount
  const totalMissing = previous.missingPhoneCount + missingPhoneCount
  const totalDuplicates = previous.duplicatePhoneCount + duplicatePhoneCount
  const status = hasMoreBatches
    ? 'sending'
    : totalAccepted === 0 && totalFailed === 0
      ? 'no_recipients'
      : totalFailed > 0 || totalMissing > 0
        ? totalAccepted > 0 ? 'partial' : 'failed'
        : 'queued'
  const completedDelivery = {
    status,
    recipientCount: previous.recipientCount + recipientUids.length,
    acceptedCount: totalAccepted,
    queuedCount: previous.queuedCount + queuedCount,
    failedCount: totalFailed,
    missingPhoneCount: totalMissing,
    duplicatePhoneCount: totalDuplicates,
    nextBatchIndex,
    totalBatches,
    currentBatchIndex: batchIndex,
    errorSummary: failures.length ? [...new Set(failures)].slice(0, 3).join(' ') : '',
  }
  let delivery
  try {
    const updatedAnnouncement = await updateAnnouncement(
      env,
      token,
      announcementId,
      claim.updateTime,
      completedDelivery,
    )
    delivery = responseDelivery(updatedAnnouncement.fields)
  } catch (error) {
    if (totalAccepted === 0) throw error
    persistenceWarnings.push(error.message)
    delivery = completedDelivery
  }
  if (persistenceWarnings.length) {
    delivery.warning = `IPROG accepted ${totalAccepted} SMS message(s), but Firestore could not save all delivery status records: ${[...new Set(persistenceWarnings)].slice(0, 3).join(' ')}`
  }
  return {
    status: 200,
    body: { delivery },
  }
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin') || ''
    const allowedOrigins = String(env.ALLOWED_ORIGINS || '')
      .split(',')
      .map((value) => value.trim())
      .filter(Boolean)

    if (origin && !allowedOrigins.includes(origin)) {
      return jsonResponse({ error: 'This website is not allowed to use the SMS API.' }, 403)
    }
    if (request.method === 'OPTIONS') {
      return jsonResponse({}, 204, origin || undefined)
    }
    if (request.method !== 'POST' || new URL(request.url).pathname !== '/api/send-alert') {
      return jsonResponse({ error: 'Not found.' }, 404, origin || undefined)
    }

    try {
      const result = await handleSendAlert(request, env)
      return jsonResponse(result.body, result.status, origin || undefined)
    } catch (error) {
      return jsonResponse({ error: error.message || 'Unable to send SMS alert.' }, 500, origin || undefined)
    }
  },
}
