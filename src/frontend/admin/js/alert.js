import React, { useState } from 'react'
import '../css/alert.css'
import { createAnnouncement, deleteAnnouncement, isSmsApiConfigured, normalizeBarangay, normalizeSmsPhone, sendSmsAnnouncement, subscribeToAnnouncements, subscribeToDismissedAnnouncements, subscribeToUsers } from '../../../services/firebase.js'

const section = React.createElement
const notificationText = (value) => typeof value === 'string' ? value : ''

const AlertPage = ({ audienceFilter = null, barangayScope = '', notificationsOnly = false, canDeleteNotifications = false }) => {
  const [alertType, setAlertType] = useState('Information')
  const [audience, setAudience] = useState(audienceFilter ? 'barangay' : 'all')
  const [recipientOptions, setRecipientOptions] = useState([])
  const [selectedRecipientUids, setSelectedRecipientUids] = useState([])
  const [priority, setPriority] = useState('medium')
  const [title, setTitle] = useState('')
  const [message, setMessage] = useState('')
  const [status, setStatus] = useState(null)
  const [isSending, setIsSending] = useState(false)
  const [filterType, setFilterType] = useState('All Types')
  const [filterDate, setFilterDate] = useState('All Dates')
  const [searchQuery, setSearchQuery] = useState('')
  const [notificationPage, setNotificationPage] = useState(1)
  const [currentTime] = useState(() => Date.now())

  const [notifications, setNotifications] = useState([])
  const [dismissedNotificationIds, setDismissedNotificationIds] = useState([])

  React.useEffect(() => {
    if (notificationsOnly) return undefined
    return subscribeToUsers({}, (users) => {
      const targetBarangay = normalizeBarangay(barangayScope)
      setRecipientOptions(users.filter((user) =>
        ['user', 'staff'].includes(user.role) &&
        (!audienceFilter || normalizeBarangay(user.barangay) === targetBarangay),
      ))
    })
  }, [audienceFilter, barangayScope, notificationsOnly])
  React.useEffect(() => {
    return subscribeToAnnouncements(setNotifications, audienceFilter, barangayScope, (error) => {
      setStatus({ type: 'error', text: `Could not load notifications: ${error.message || 'Check your connection and account permissions.'}` })
    })
  }, [audienceFilter, barangayScope])
  React.useEffect(() => {
    if (!notificationsOnly) return undefined
    return subscribeToDismissedAnnouncements(setDismissedNotificationIds)
  }, [notificationsOnly])
  const formatDate = (createdAt) => createdAt?.toDate
    ? createdAt.toDate().toISOString().split('T')[0]
    : 'Sending...'
  const formatSmsStatus = (notification) => {
    if (notification.channel !== 'sms') return '—'
    const delivery = notification.smsDelivery
    if (!delivery) return 'Pending'
    if (delivery.status === 'sending') return 'Sending'
    if (delivery.status === 'queued') return `${delivery.queuedCount || 0} queued; delivery unconfirmed`
    if (delivery.status === 'partial') return `${delivery.queuedCount || 0} queued, ${delivery.failedCount || 0} failed`
    if (delivery.status === 'no_recipients') return 'No valid recipients'
    return `${delivery.failedCount || 0} failed`
  }

  const filteredNotifications = notifications
    .filter((notification) => !dismissedNotificationIds.includes(notification.id))
    .filter((notification) =>
      filterType === 'All Types' ? true : notification.type === filterType,
    )
    .filter((notification) =>
      filterDate === 'All Dates'
        ? true
        : filterDate === 'Today'
        ? notification.createdAt?.toDate && notification.createdAt.toDate().toDateString() === new Date().toDateString()
        : filterDate === 'This Week'
        ? notification.createdAt?.toDate && notification.createdAt.toDate() >= new Date(currentTime - 7 * 24 * 60 * 60 * 1000)
        : true,
    )
    .filter((notification) =>
      notificationText(notification.title).toLowerCase().includes(searchQuery.toLowerCase()) ||
      notificationText(notification.message).toLowerCase().includes(searchQuery.toLowerCase()),
    )

  const notificationsPerPage = 3
  const notificationPageCount = Math.max(1, Math.ceil(filteredNotifications.length / notificationsPerPage))
  const safeNotificationPage = Math.min(notificationPage, notificationPageCount)
  const visibleNotifications = filteredNotifications.slice(
    (safeNotificationPage - 1) * notificationsPerPage,
    safeNotificationPage * notificationsPerPage,
  )

  const handleDismissNotification = async (notificationId) => {
    try {
      await deleteAnnouncement(notificationId)
    } catch (error) {
      setStatus({ type: 'error', text: error.message || 'Unable to delete notification.' })
    }
  }

  const handleSubmit = async (event) => {
    event.preventDefault()
    if (!title.trim() || !message.trim()) {
      setStatus({ type: 'error', text: 'Please enter both a title and a message.' })
      return
    }
    if (`${title.trim()}\n${message.trim()}`.length > 1600) {
      setStatus({ type: 'error', text: 'The alert title and message must not exceed 1,600 characters for SMS.' })
      return
    }
    if (audienceFilter && (!['barangay', 'selected'].includes(audience) || !barangayScope)) {
      setStatus({ type: 'error', text: 'Staff alerts can only target the assigned barangay.' })
      return
    }
    if (audience === 'selected' && !selectedRecipientUids.length) {
      setStatus({ type: 'error', text: 'Select at least one recipient for an individual SMS alert.' })
      return
    }
    if (!isSmsApiConfigured()) {
      setStatus({ type: 'error', text: 'SMS sending is not configured yet. Configure VITE_SMS_API_URL and rebuild the website.' })
      return
    }
    setIsSending(true)
    let announcementSaved = false
    try {
      const seenPhones = new Set()
      const recipients = audience === 'selected'
        ? selectedRecipientUids.filter((uid) => {
            const phone = normalizeSmsPhone(recipientOptions.find((user) => user.uid === uid)?.phone)
            if (!phone) return true
            if (seenPhones.has(phone)) return false
            seenPhones.add(phone)
            return true
          })
        : []
      const announcement = await createAnnouncement({ channel: 'sms', type: alertType, audience, priority, title, message, barangay: audience === 'barangay' ? barangayScope : undefined, recipientUids: recipients })
      announcementSaved = true
      const delivery = await sendSmsAnnouncement(announcement.id, audience, audience === 'barangay' ? barangayScope : undefined, recipients)
      const audienceLabel = audience === 'barangay'
        ? `${barangayScope} residents`
        : audience === 'selected'
          ? `${recipients.length} selected recipient${recipients.length === 1 ? '' : 's'}`
          : 'the selected audience'
      const deliveryLabel = delivery.status === 'no_recipients'
        ? 'No recipients had a valid saved phone number.'
        : `${delivery.queuedCount || delivery.acceptedCount || 0} SMS queued by IPROG (not confirmed delivered)${delivery.failedCount ? `; ${delivery.failedCount} failed` : ''}${delivery.missingPhoneCount ? `; ${delivery.missingPhoneCount} missing or invalid phone numbers` : ''}.`
      setStatus({
        type: delivery.warning ? 'warning' : delivery.status === 'failed' ? 'error' : 'success',
        text: `Alert published for ${audienceLabel}. ${delivery.warning || deliveryLabel}`,
      })
      setTitle('')
      setMessage('')
    } catch (error) {
      setStatus({
        type: 'error',
        text: announcementSaved
          ? `Alert published in the app, but SMS delivery did not complete: ${error.message || 'Unknown SMS API error.'}`
          : error.message || 'Unable to publish alert.',
      })
    } finally {
      setIsSending(false)
    }
  }

  const handleCancel = (event) => {
    event.preventDefault()
    setAlertType('Information')
    setAudience(audienceFilter ? 'barangay' : 'all')
    setSelectedRecipientUids([])
    setPriority('medium')
    setTitle('')
    setMessage('')
    setStatus(null)
  }

  return section(
    'div',
    { className: 'dashboard-card alert-page' },
      section(
        'div',
        { className: 'page-header' },
        section('h1', null, notificationsOnly ? 'System Notification' : 'Create SMS Alert'),
        section('p', null, notificationsOnly ? 'Review and manage recent system notifications.' : 'Choose an alert type and target audience. The alert will be sent by SMS to saved phone numbers.'),
      ),
    status &&
      section(
        'div',
        { className: `alert-status alert-status--${status.type}` },
        status.text,
      ),
    section(
      'div',
      { className: `alert-layout${notificationsOnly ? ' alert-layout--notifications-only' : ' alert-layout--alert-only'}` },
      !notificationsOnly && section(
        'form',
        { className: 'alert-form', onSubmit: handleSubmit },
        section(
          'div',
          { className: 'alert-form__grid' },
          section(
            'div',
            { className: 'form-group' },
            section('label', { htmlFor: 'alert-type' }, 'Alert Type'),
            section(
              'select',
              {
                id: 'alert-type',
                value: alertType,
                onChange: (event) => setAlertType(event.target.value),
              },
              section('option', { value: 'Information' }, 'Information'),
              section('option', { value: 'Warning' }, 'Warning'),
              section('option', { value: 'Evacuation' }, 'Evacuation'),
              section('option', { value: 'Advisory' }, 'Advisory'),
            ),
          ),
          section(
            'div',
            { className: 'form-group' },
            section('label', { htmlFor: 'audience' }, 'Target Audience'),
            section(
              'select',
              {
                id: 'audience',
                value: audience,
                onChange: (event) => setAudience(event.target.value),
              },
              audienceFilter
                ? [
                    section('option', { key: 'barangay', value: 'barangay' }, barangayScope ? `My Barangay (${barangayScope})` : 'My Barangay'),
                    section('option', { key: 'selected', value: 'selected' }, 'Selected recipients in my barangay'),
                  ]
                : [
                    section('option', { key: 'evacuees', value: 'evacuees' }, 'Evacuees'),
                    section('option', { key: 'staff', value: 'staff' }, 'Staff'),
                    section('option', { key: 'all', value: 'all' }, 'All Residents'),
                    section('option', { key: 'selected', value: 'selected' }, 'Selected recipients'),
                  ],
            ),
          ),
          audience === 'selected' && section(
            'div',
            { className: 'form-group' },
            section('label', { htmlFor: 'sms-recipients' }, `SMS Recipients (${selectedRecipientUids.length} selected)`),
            section('select', {
              id: 'sms-recipients',
              multiple: true,
              size: 8,
              value: selectedRecipientUids,
              onChange: (event) => setSelectedRecipientUids(
                Array.from(event.target.selectedOptions, (option) => option.value),
              ),
              'aria-describedby': 'sms-recipients-help',
            }, recipientOptions.map((user) => section(
              'option',
              { key: user.uid, value: user.uid },
              `${user.name || user.email || user.uid} — ${user.role}${user.phone ? ` — ${user.phone}` : ' — no phone'}`,
            ))),
            section('small', { id: 'sms-recipients-help' }, 'Use Ctrl-click (Windows) or Command-click (Mac) to select multiple recipients. Staff can select only people in their assigned barangay.'),
          ),
          section(
            'div',
            { className: 'form-group' },
            section('label', { htmlFor: 'priority' }, 'Priority'),
            section(
              'select',
              {
                id: 'priority',
                value: priority,
                onChange: (event) => setPriority(event.target.value),
              },
              section('option', { value: 'low' }, 'Low'),
              section('option', { value: 'medium' }, 'Medium'),
              section('option', { value: 'high' }, 'High'),
            ),
          ),
        ),
        section(
          'div',
          { className: 'form-group' },
          section('label', { htmlFor: 'alert-title' }, 'Alert Title'),
          section('input', {
            id: 'alert-title',
            type: 'text',
            value: title,
            placeholder: 'Enter your alert title',
            onChange: (event) => setTitle(event.target.value),
          }),
        ),
        section(
          'div',
          { className: 'form-group' },
          section('label', { htmlFor: 'alert-message' }, 'Message'),
          section('textarea', {
            id: 'alert-message',
            value: message,
            placeholder: 'Type the alert message here',
            onChange: (event) => setMessage(event.target.value),
          }),
        ),
        section(
          'div',
          { className: 'alert-form-actions' },
          section('button', { className: 'button button--cancel', type: 'button', onClick: handleCancel, disabled: isSending }, 'Cancel'),
          section('button', { className: 'button button--send', type: 'submit', disabled: isSending }, isSending ? 'Sending SMS...' : 'Send Alert'),
        ),
      ),
      notificationsOnly && section(
        'aside',
        { className: `notification-panel${notificationsOnly ? ' notification-panel--standalone' : ''}` },
        section(
          'div',
          { className: 'notification-header' },
          section('h2', null, 'System Notification'),
          section(
            'div',
            { className: 'notification-filter' },
            section('button', {
              type: 'button',
              className: 'button button--filter',
              onClick: () => {
                setFilterType(
                  filterType === 'All Types'
                    ? 'Information'
                    : filterType === 'Information'
                    ? 'Warning'
                    : filterType === 'Warning'
                    ? 'Evacuation'
                    : filterType === 'Evacuation'
                    ? 'Advisory'
                    : 'All Types',
                )
                setNotificationPage(1)
              },
            }, filterType),
            section('button', {
              type: 'button',
              className: 'button button--filter',
              onClick: () => {
                setFilterDate(filterDate === 'All Dates' ? 'Today' : filterDate === 'Today' ? 'This Week' : 'All Dates')
                setNotificationPage(1)
              },
            }, filterDate),
          ),
        ),
        section('input', {
          className: 'notification-search',
          type: 'search',
          placeholder: 'Search old notifications...',
          value: searchQuery,
          onChange: (event) => {
            setSearchQuery(event.target.value)
            setNotificationPage(1)
          },
        }),
        section(
          'div',
          { className: 'notification-table-wrap' },
          section(
            'table',
            { className: 'notification-table' },
            section('thead', null, section('tr', null,
              section('th', null, 'Title'),
              section('th', null, 'Type'),
              section('th', null, 'Date'),
              section('th', null, 'Message'),
              section('th', null, 'SMS Result'),
              canDeleteNotifications && section('th', { className: 'notification-table__action-heading' }, 'Action'),
            )),
            section(
              'tbody',
              null,
              visibleNotifications.length === 0
                ? section('tr', null, section('td', { colSpan: canDeleteNotifications ? 6 : 5, className: 'notification-empty' }, 'No notifications found.'))
                : visibleNotifications.map((notification) => {
                    const title = notificationText(notification.title) || 'Untitled notification'
                    const type = notificationText(notification.type) || 'Information'
                    return section('tr', { key: notification.id },
                    section('td', { className: 'notification-table__title' }, title),
                    section('td', null, section('span', { className: `notification-type notification-type--${type.toLowerCase()}` }, type)),
                    section('td', { className: 'notification-table__date' }, formatDate(notification.createdAt)),
                    section('td', { className: 'notification-table__message' }, notificationText(notification.message) || 'No message available.'),
                    section('td', { className: 'notification-table__sms-status' }, formatSmsStatus(notification)),
                    canDeleteNotifications && section('td', { className: 'notification-table__action' }, section('button', {
                      className: 'notification-item__delete',
                      type: 'button',
                      onClick: () => handleDismissNotification(notification.id),
                      'aria-label': `Delete ${title} notification`,
                    }, 'Delete')),
                  )}),
            ),
          ),
        ),
        notificationPageCount > 1 && section(
          'nav',
          { className: 'notification-pagination', 'aria-label': 'Notification pages' },
          Array.from({ length: notificationPageCount }, (_, index) => {
            const page = index + 1
            return section(
              'button',
              {
                key: page,
                type: 'button',
                className: `notification-page-number${safeNotificationPage === page ? ' is-active' : ''}`,
                onClick: () => setNotificationPage(page),
                'aria-label': `View notification page ${page}`,
                'aria-current': safeNotificationPage === page ? 'page' : undefined,
              },
              page,
            )
          }),
        ),
      ),
    ),
  )
}

export default AlertPage
