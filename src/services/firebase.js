// Import the functions you need from the SDKs you need
import { initializeApp, deleteApp } from "firebase/app";
import { getAnalytics } from "firebase/analytics";
import {
  createUserWithEmailAndPassword,
  getAuth,
  signInWithEmailAndPassword,
  signOut,
  updatePassword,
  updateProfile,
  GoogleAuthProvider,
  signInWithPopup,
} from "firebase/auth";
import {
  getFirestore,
  collection,
  addDoc,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  where,
} from "firebase/firestore";

// Your web app's Firebase configuration
// For Firebase JS SDK v7.20.0 and later, measurementId is optional
const firebaseConfig = {
  apiKey: "AIzaSyCKHpTCE-Z_61t2wYZWfi0iGuB00nrz7NE",
  authDomain: "evacready.firebaseapp.com",
  projectId: "evacready",
  storageBucket: "evacready.firebasestorage.app",
  messagingSenderId: "279856673348",
  appId: "1:279856673348:web:8543720d8e673260124211",
  measurementId: "G-GHPV6BGPXW"
};

// Initialize Firebase
const app = initializeApp(firebaseConfig);
const analytics = getAnalytics(app);
const auth = getAuth(app);
const db = getFirestore(app);

export { db };

export async function syncUserProfile(user, extraData = {}, firestoreInstance = db) {
  const userDocRef = doc(firestoreInstance, "users", user.uid)
  const userSnapshot = await getDoc(userDocRef)

  const profile = {
    uid: user.uid,
    email: user.email,
    name: user.displayName || extraData.name || "",
    role: extraData.role || "user",
    address: extraData.address || "",
    barangay: extraData.barangay || "",
    phone: extraData.phone || "",
    ...(extraData.age ? { age: extraData.age } : {}),
    ...(extraData.vulnerableSector ? { vulnerableSector: extraData.vulnerableSector } : {}),
    ...(extraData.idType ? { idType: extraData.idType } : {}),
    ...(extraData.idNumber ? { idNumber: extraData.idNumber } : {}),
    status: extraData.status || (userSnapshot.exists() ? userSnapshot.data().status || "Inactive" : "Inactive"),
    provider: extraData.provider || "email",
    updatedAt: serverTimestamp(),
    ...(extraData.idPhotoUrl ? { idPhotoUrl: extraData.idPhotoUrl } : {}),
    ...(userSnapshot.exists() ? {} : { createdAt: serverTimestamp() }),
  }

  await setDoc(userDocRef, profile, { merge: true })
  return profile
}

export async function registerWithEmailPassword({ email, password, name, role = "user", address = "", barangay = "", phone = "", age = "", vulnerableSector = "", idType = "", idNumber = "", idPhotoUrl = "" }) {
  let credential
  try {
    credential = await createUserWithEmailAndPassword(auth, email, password)
  } catch (error) {
    if (error.code !== "auth/email-already-in-use") throw error
    credential = await signInWithEmailAndPassword(auth, email, password)
    const existingProfile = await getDoc(doc(db, "users", credential.user.uid))
    if (existingProfile.exists()) {
      await signOut(auth)
      throw error
    }
  }

  try {
    await updateProfile(credential.user, { displayName: name })
    await syncUserProfile(credential.user, { name, role, address, barangay, phone, age, vulnerableSector, idType, idNumber, idPhotoUrl, provider: "email" })
    return credential.user
  } catch (error) {
    await signOut(auth)
    throw new Error(`Your sign-in account exists, but its profile could not be saved: ${error.message}. Submit the form again with the same email and password to finish creating the profile.`, { cause: error })
  }
}

// Creates a Firebase Auth account for a staff member using a temporary secondary
// app instance so the admin's own signed-in session is not replaced in the process.
export async function createStaffAccount({ email, password, name, barangay = "" }) {
  const secondaryApp = initializeApp(firebaseConfig, `Secondary-${Date.now()}`)
  const secondaryAuth = getAuth(secondaryApp)
  try {
    const credential = await createUserWithEmailAndPassword(secondaryAuth, email, password)
    await updateProfile(credential.user, { displayName: name })
    // The primary session remains the authenticated admin, which authorizes creation
    // of the staff profile without allowing residents to assign themselves this role.
    await syncUserProfile(credential.user, { name, role: "staff", barangay, provider: "email" })
    return credential.user
  } finally {
    await signOut(secondaryAuth)
    await deleteApp(secondaryApp)
  }
}

export async function signInWithEmailPassword(email, password) {
  const credential = await signInWithEmailAndPassword(auth, email, password)
  return credential.user
}

export async function signOutUser() {
  await signOut(auth)
}

export async function changeCurrentUserPassword(password) {
  const user = auth.currentUser
  if (!user) throw new Error("You must be signed in to change your password.")
  await updatePassword(user, password)
}

export async function setCurrentStaffStatus(status) {
  const user = auth.currentUser
  if (!user) return
  const profile = await getUserProfile(user.uid)
  if (profile?.role === "staff") {
    await updateDoc(doc(db, "users", user.uid), { status, updatedAt: serverTimestamp() })
  }
}

export async function signInWithGoogle() {
  const provider = new GoogleAuthProvider()
  const credential = await signInWithPopup(auth, provider)
  const user = credential.user

  await syncUserProfile(user, {
    name: user.displayName || "",
    role: "user",
    provider: "google",
  })

  return user
}

export function getCurrentUser() {
  return auth.currentUser
}

export function onAuthStateChanged(callback) {
  return auth.onAuthStateChanged(callback)
}

export async function createDocument(collectionName, data) {
  const docRef = await addDoc(collection(db, collectionName), {
    ...data,
    createdAt: serverTimestamp(),
  });

  return docRef;
}

export async function createUserProfile(userData) {
  const docRef = await addDoc(collection(db, "users"), {
    ...userData,
    createdAt: serverTimestamp(),
  });

  return docRef;
}

export async function createEvacuationCenter({ name, barangay, location, coords = "", capacity, imageUrl = "" }) {
  const centerCapacity = Number(capacity)
  if (!Number.isInteger(centerCapacity) || centerCapacity < 1) {
    throw new Error("Capacity must be a whole number greater than zero.")
  }

  return addDoc(collection(db, "evacuationCenters"), {
    name: name.trim(),
    barangay: barangay.trim(),
    location: location.trim(),
    coords: coords.trim(),
    capacity: centerCapacity,
    availableSlots: centerCapacity,
    lastCheckInResidentUid: "",
    imageUrl: imageUrl.trim(),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  })
}

export function subscribeToEvacuationCenters(callback) {
  return onSnapshot(collection(db, "evacuationCenters"), (snapshot) => {
    callback(snapshot.docs.map((centerDoc) => ({ id: centerDoc.id, ...centerDoc.data() })))
  }, (error) => {
    console.error("Error subscribing to evacuation centers:", error)
    callback([])
  })
}

export async function deleteEvacuationCenter(centerId) {
  await deleteDoc(doc(db, "evacuationCenters", centerId))
}

export async function checkIntoEvacuationCenter(centerId, residentUid) {
  const centerRef = doc(db, "evacuationCenters", centerId)
  const checkInRef = doc(db, "evacuationCenters", centerId, "checkIns", residentUid)
  const residentRef = doc(db, "users", residentUid)
  const evacueeRef = doc(db, "evacuees", residentUid)
  const historyRef = doc(collection(db, "evacueeHistory"))

  const visit = await runTransaction(db, async (transaction) => {
    const [centerSnapshot, checkInSnapshot, residentSnapshot] = await Promise.all([
      transaction.get(centerRef),
      transaction.get(checkInRef),
      transaction.get(residentRef),
    ])

    if (!centerSnapshot.exists()) throw new Error("This evacuation center is no longer available.")
    if (checkInSnapshot.exists()) throw new Error("You have already checked in at this evacuation center.")
    if (!residentSnapshot.exists()) throw new Error("Your resident profile is unavailable.")

    const availableSlots = Number(centerSnapshot.data().availableSlots)
    if (!Number.isInteger(availableSlots) || availableSlots < 1) {
      throw new Error("This evacuation center is full.")
    }

    transaction.set(checkInRef, {
      residentUid,
      residentName: residentSnapshot.data().name || "Resident",
      phone: residentSnapshot.data().phone || "",
      barangay: residentSnapshot.data().barangay || "",
      barangayKey: normalizeBarangay(residentSnapshot.data().barangay),
      vulnerableSector: residentSnapshot.data().vulnerableSector || "None",
      centerName: centerSnapshot.data().name || "Evacuation Center",
      historyId: historyRef.id,
      checkedInAt: serverTimestamp(),
    })
    transaction.update(centerRef, {
      availableSlots: availableSlots - 1,
      lastCheckInResidentUid: residentUid,
      updatedAt: serverTimestamp(),
    })

    return {
      residentUid,
      residentName: residentSnapshot.data().name || "Resident",
      phone: residentSnapshot.data().phone || "",
      barangay: residentSnapshot.data().barangay || "",
      barangayKey: normalizeBarangay(residentSnapshot.data().barangay),
      vulnerableSector: residentSnapshot.data().vulnerableSector || "None",
      centerId,
      centerName: centerSnapshot.data().name || "Evacuation Center",
    }
  })

  await setDoc(evacueeRef, {
    ...visit,
    status: "Active",
    checkedInAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  })
  await setDoc(historyRef, {
    ...visit,
    status: "Active",
    checkedInAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  })
}

export async function activateResidentAtCenter(centerId, residentUid) {
  const residentRef = doc(db, "users", residentUid)
  const residentSnapshot = await getDoc(residentRef)
  if (!residentSnapshot.exists() || residentSnapshot.data().role !== "user") {
    throw new Error("This resident profile is unavailable.")
  }

  const previousStatus = residentSnapshot.data().status || "Inactive"
  const previousCenterId = residentSnapshot.data().evacuationCenterId || ""
  const selectedCenterCheckInRef = doc(db, "evacuationCenters", centerId, "checkIns", residentUid)
  const selectedCenterCheckIn = await getDoc(selectedCenterCheckInRef)
  if (selectedCenterCheckIn.exists()) {
    await updateDoc(residentRef, { status: "Active", evacuationCenterId: centerId, updatedAt: serverTimestamp() })
    return
  }

  const existingCheckInRef = previousCenterId
    ? doc(db, "evacuationCenters", previousCenterId, "checkIns", residentUid)
    : null
  const existingCheckIn = existingCheckInRef ? await getDoc(existingCheckInRef) : null

  if (existingCheckIn?.exists()) {
    await updateDoc(residentRef, { status: "Active", updatedAt: serverTimestamp() })
    return
  }

  await updateDoc(residentRef, { status: "Active", evacuationCenterId: centerId, updatedAt: serverTimestamp() })
  try {
    await checkIntoEvacuationCenter(centerId, residentUid)
  } catch (error) {
    await updateDoc(residentRef, { status: previousStatus, evacuationCenterId: previousCenterId, updatedAt: serverTimestamp() })
    throw error
  }
}

export async function deactivateResidentFromCenter(residentUid) {
  const residentRef = doc(db, "users", residentUid)
  const residentSnapshot = await getDoc(residentRef)
  if (!residentSnapshot.exists()) throw new Error("This resident profile is unavailable.")

  const centerId = residentSnapshot.data().evacuationCenterId || ""
  if (!centerId) {
    const resident = residentSnapshot.data()
    const checkoutRecord = {
      residentUid,
      residentName: resident.name || "Resident",
      phone: resident.phone || "",
      barangay: resident.barangay || "",
      barangayKey: normalizeBarangay(resident.barangay),
      centerId: "",
      centerName: "Not recorded",
      status: "Checked out",
      checkedOutAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    }
    await setDoc(doc(db, "evacuees", residentUid), checkoutRecord, { merge: true })
    await setDoc(doc(collection(db, "evacueeHistory")), checkoutRecord)
    await updateDoc(residentRef, { status: "Inactive", updatedAt: serverTimestamp() })
    return
  }

  const centerRef = doc(db, "evacuationCenters", centerId)
  const checkInRef = doc(db, "evacuationCenters", centerId, "checkIns", residentUid)
  const evacueeRef = doc(db, "evacuees", residentUid)
  const activeCheckInSnapshot = await getDoc(checkInRef)
  if (!activeCheckInSnapshot.exists()) {
    await updateDoc(residentRef, { status: "Inactive", updatedAt: serverTimestamp() })
    return
  }

  await updateDoc(residentRef, { status: "Inactive", updatedAt: serverTimestamp() })
  const checkout = await runTransaction(db, async (transaction) => {
    const [centerSnapshot, checkInSnapshot] = await Promise.all([
      transaction.get(centerRef),
      transaction.get(checkInRef),
    ])
    if (!centerSnapshot.exists() || !checkInSnapshot.exists()) {
      throw new Error("The resident's active evacuation-center assignment was not found.")
    }

    const capacity = Number(centerSnapshot.data().capacity)
    const availableSlots = Number(centerSnapshot.data().availableSlots)
    if (!Number.isInteger(capacity) || !Number.isInteger(availableSlots) || availableSlots >= capacity) {
      throw new Error("The evacuation center availability cannot be restored.")
    }

    transaction.delete(checkInRef)
    transaction.update(centerRef, {
      availableSlots: availableSlots + 1,
      lastCheckInResidentUid: residentUid,
      updatedAt: serverTimestamp(),
    })

    return {
      residentUid,
      residentName: checkInSnapshot.data().residentName || "Resident",
      phone: checkInSnapshot.data().phone || "",
      barangay: checkInSnapshot.data().barangay || "",
      barangayKey: checkInSnapshot.data().barangayKey || normalizeBarangay(checkInSnapshot.data().barangay),
      centerId,
      centerName: checkInSnapshot.data().centerName || "Evacuation Center",
      historyId: checkInSnapshot.data().historyId || "",
    }
  })

  const checkoutRecord = {
    ...checkout,
    status: "Checked out",
    checkedOutAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  }
  await setDoc(evacueeRef, checkoutRecord, { merge: true })
  if (checkout.historyId) {
    await updateDoc(doc(db, "evacueeHistory", checkout.historyId), checkoutRecord)
  } else {
    await setDoc(doc(collection(db, "evacueeHistory")), checkoutRecord)
  }
}

export function subscribeToActiveEvacuees({ barangay = "" } = {}, callback) {
  const normalizedBarangay = normalizeBarangay(barangay)
  const evacuees = collection(db, "evacuees")
  const checkInQuery = normalizedBarangay
    ? query(evacuees, where("barangay", "==", barangay))
    : evacuees

  return onSnapshot(checkInQuery, (snapshot) => {
    callback(snapshot.docs.map((evacueeDoc) => ({ id: evacueeDoc.id, ...evacueeDoc.data() })))
  }, (error) => {
    console.error("Error subscribing to active evacuees:", error)
    callback([])
  })
}

export function subscribeToEvacueeHistory({ barangay = "" } = {}, callback) {
  const records = collection(db, "evacueeHistory")
  const historyQuery = barangay ? query(records, where("barangay", "==", barangay)) : records

  return onSnapshot(historyQuery, (snapshot) => {
    callback(snapshot.docs.map((record) => ({ id: record.id, ...record.data() })))
  }, (error) => {
    console.error("Error subscribing to evacuee history:", error)
    callback([])
  })
}

export function subscribeToCenterCheckIns(centerId, callback) {
  if (!centerId) {
    callback([])
    return () => {}
  }
  const checkIns = collection(db, "evacuationCenters", centerId, "checkIns")
  return onSnapshot(checkIns, (snapshot) => {
    callback(snapshot.docs.map((checkIn) => ({
      id: checkIn.id,
      ...checkIn.data(),
    })))
  }, (error) => {
    console.error("Error subscribing to evacuation-center check-ins:", error)
    callback([])
  })
}

export async function deleteEvacueeHistory(historyId) {
  await deleteDoc(doc(db, "evacueeHistory", historyId))
}

export function subscribeToResidentEvacueeHistory(residentUid, callback) {
  const historyQuery = query(collection(db, "evacueeHistory"), where("residentUid", "==", residentUid))

  return onSnapshot(historyQuery, (snapshot) => {
    const records = snapshot.docs.map((record) => ({ id: record.id, ...record.data() }))
    records.sort((a, b) => (b.checkedInAt?.toMillis?.() || 0) - (a.checkedInAt?.toMillis?.() || 0))
    callback(records)
  }, (error) => {
    console.error("Error subscribing to resident check-in history:", error)
    callback([])
  })
}

// Normalizes barangay names so common abbreviations (e.g. "Brgy 5") match their
// full form (e.g. "Barangay 5").
export function normalizeBarangay(value) {
  return (value || "")
    .trim()
    .toLowerCase()
    .replace(/\bbrgy\.?\b/g, "barangay")
    .replace(/\s+/g, " ")
}

function floodProneBarangayId(barangay) {
  return normalizeBarangay(barangay).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")
}

export function subscribeToFloodProneBarangays(callback, onError) {
  return onSnapshot(collection(db, "floodProneBarangays"), (snapshot) => {
    callback(snapshot.docs.map((barangayDoc) => ({ id: barangayDoc.id, ...barangayDoc.data() })))
  }, onError)
}

export function subscribeToFloodProneStatus(barangay, callback) {
  const normalizedBarangay = (barangay || "").trim()
  if (!normalizedBarangay) {
    callback(false)
    return () => {}
  }

  const barangayQuery = query(
    collection(db, "floodProneBarangays"),
    where("barangay", "==", normalizedBarangay),
  )
  return onSnapshot(barangayQuery, (snapshot) => callback(!snapshot.empty), (error) => {
    console.error("Error subscribing to flood-prone status:", error)
    callback(false)
  })
}

export async function setFloodProneBarangay(barangay, isFloodProne) {
  const user = auth.currentUser
  if (!user) throw new Error("You must be signed in to manage flood-prone barangays.")

  const profile = await getUserProfile(user.uid)
  if (profile?.role !== "admin") throw new Error("Only administrators can manage flood-prone barangays.")

  const trimmedBarangay = (barangay || "").trim()
  if (!trimmedBarangay || trimmedBarangay.length > 80) {
    throw new Error("Barangay must be between 1 and 80 characters.")
  }

  const barangayRef = doc(db, "floodProneBarangays", floodProneBarangayId(trimmedBarangay))
  if (!isFloodProne) return deleteDoc(barangayRef)

  return setDoc(barangayRef, {
    barangay: trimmedBarangay,
    updatedBy: user.uid,
    updatedAt: serverTimestamp(),
  })
}

// Live-subscribes to the "users" collection, optionally filtered by role and/or barangay.
// Both are compared client-side (trimmed, case-insensitive) since manually edited
// records can differ in casing/whitespace from the dropdown-selected/registered value.
export function subscribeToUsers({ role, barangay } = {}, callback) {
  const normalizedRole = role ? role.trim().toLowerCase() : ""
  const normalizedBarangay = normalizeBarangay(barangay)

  return onSnapshot(collection(db, "users"), (snapshot) => {
    let users = snapshot.docs.map((docSnap) => ({ uid: docSnap.id, ...docSnap.data() }))
    if (normalizedRole) {
      users = users.filter((user) => (user.role || "").trim().toLowerCase() === normalizedRole)
    }
    if (normalizedBarangay) {
      users = users.filter((user) => normalizeBarangay(user.barangay) === normalizedBarangay)
    }
    callback(users)
  }, (error) => {
    console.error("Error subscribing to users:", error)
    callback([])
  })
}

export async function updateUserProfileFields(uid, updates) {
  await updateDoc(doc(db, "users", uid), updates)
}

export async function completeGoogleResidentProfile({ name, age, vulnerableSector, barangay, phone, idType, idNumber, idPhotoUrl }) {
  const user = auth.currentUser
  if (!user || !user.providerData.some((provider) => provider.providerId === "google.com")) {
    throw new Error("Sign in with Google before completing your resident profile.")
  }

  const profileRef = doc(db, "users", user.uid)
  await Promise.all([
    updateDoc(profileRef, {
      name: name.trim(),
      age,
      vulnerableSector,
      barangay: barangay.trim(),
      phone: phone.trim(),
      idType: idType.trim(),
      idNumber: idNumber.trim(),
      idPhotoUrl,
      updatedAt: serverTimestamp(),
    }),
    updateProfile(user, { displayName: name.trim() }),
  ])
}

export async function updateCurrentUserProfile({ name, phone, barangay }) {
  const user = auth.currentUser
  if (!user) throw new Error("You must be signed in to update your profile.")

  const profileUpdates = {
    name: name.trim(),
    phone: phone.trim(),
    barangay: barangay.trim(),
    updatedAt: serverTimestamp(),
  }

  await Promise.all([
    updateDoc(doc(db, "users", user.uid), profileUpdates),
    updateProfile(user, { displayName: profileUpdates.name }),
  ])
}

export async function markCurrentUserNotificationsRead() {
  const user = auth.currentUser
  if (!user) return
  await updateDoc(doc(db, "users", user.uid), { lastNotificationReadAt: serverTimestamp() })
}

export async function deleteUserProfile(uid) {
  await deleteDoc(doc(db, "users", uid))
}

export async function getUserProfile(uid) {
  const snapshot = await getDoc(doc(db, "users", uid))
  return snapshot.exists() ? snapshot.data() : null
}

// Live-subscribes to a single user's profile document (e.g. to react to admin edits without re-login).
export function subscribeToUserProfile(uid, callback) {
  return onSnapshot(doc(db, "users", uid), (snapshot) => {
    callback(snapshot.exists() ? snapshot.data() : null)
  })
}

export async function createAnnouncement({ channel = "web", type, audience, priority, title, message, barangay, recipientUids = [] }) {
  const user = auth.currentUser
  if (!user) throw new Error("You must be signed in to send an announcement.")

  const senderProfile = await getUserProfile(user.uid)
  if (!senderProfile || !["staff", "admin"].includes(senderProfile.role)) {
    throw new Error("This account is not configured as a staff or admin account in Firestore. Ask an administrator to create the staff account from User Management, then sign in with that account.")
  }

  if (senderProfile.role === "staff" &&
    (!["barangay", "selected"].includes(audience) ||
      (audience === "barangay" && normalizeBarangay(barangay) !== normalizeBarangay(senderProfile.barangay)))) {
    throw new Error("Staff can only send alerts to their assigned barangay.")
  }

  if (audience === "selected") {
    const uniqueRecipientUids = [...new Set(recipientUids)]
    if (!uniqueRecipientUids.length || uniqueRecipientUids.length > 1000) {
      throw new Error("Select between 1 and 1,000 SMS recipients.")
    }
    if (uniqueRecipientUids.some((uid) => typeof uid !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(uid))) {
      throw new Error("Selected recipients are invalid.")
    }
    recipientUids = uniqueRecipientUids
  } else if (recipientUids.length) {
    throw new Error("Recipient IDs are only valid for a selected-recipient alert.")
  }

  const announcement = {
    channel,
    type,
    audience,
    priority,
    title: title.trim(),
    message: message.trim(),
    authorUid: user.uid,
    createdAt: serverTimestamp(),
  }

  if (audience === "barangay") {
    if (!barangay || !barangay.trim()) throw new Error("A barangay is required for barangay-specific alerts.")
    announcement.barangay = barangay.trim()
  }
  if (audience === "selected") {
    announcement.recipientUids = recipientUids
    if (senderProfile.role === "staff") announcement.barangay = senderProfile.barangay
  }

  return addDoc(collection(db, "announcements"), announcement)
}

export function isSmsApiConfigured() {
  return Boolean(import.meta.env.VITE_SMS_API_URL?.trim())
}

export async function sendSmsAnnouncement(announcementId, audience, barangay = "", selectedRecipientUids = []) {
  const endpoint = import.meta.env.VITE_SMS_API_URL?.trim()
  const user = auth.currentUser
  if (!endpoint) throw new Error("The SMS API URL is not configured.")
  if (!user) throw new Error("You must be signed in to send an SMS alert.")

  let recipientUids
  const seenPhones = new Set()
  let duplicatePhoneCount = 0
  if (audience === "selected") {
    recipientUids = [...new Set(selectedRecipientUids)]
  } else {
    const role = audience === "staff" ? "staff" : "user"
    const profileSnapshot = await getDocs(query(collection(db, "users"), where("role", "==", role)))
    const targetBarangay = normalizeBarangay(barangay)
    recipientUids = []
    for (const profileDoc of profileSnapshot.docs) {
      const profile = profileDoc.data()
      if (audience === "evacuees" && profile.status !== "Active") continue
      if (audience === "barangay" && normalizeBarangay(profile.barangay) !== targetBarangay) continue
      const phone = normalizeSmsPhone(profile.phone)
      if (phone && seenPhones.has(phone)) {
        duplicatePhoneCount += 1
        continue
      }
      if (phone) seenPhones.add(phone)
      recipientUids.push(profileDoc.id)
    }
  }

  if (!recipientUids.length) {
    await updateDoc(doc(db, "announcements", announcementId), {
      smsDelivery: {
        status: "no_recipients",
        provider: "iprogsms",
        recipientCount: 0,
        acceptedCount: 0,
        queuedCount: 0,
        failedCount: 0,
        missingPhoneCount: 0,
        duplicatePhoneCount,
        nextBatchIndex: 0,
        totalBatches: 1,
        currentBatchIndex: 0,
      },
      smsDeliveryUpdatedAt: serverTimestamp(),
    })
    return {
      status: "no_recipients",
      recipientCount: 0,
      acceptedCount: 0,
      failedCount: 0,
      missingPhoneCount: 0,
      duplicatePhoneCount,
    }
  }

  const token = await user.getIdToken()
  const totalBatches = Math.ceil(recipientUids.length / 10)
  let delivery
  for (let batchIndex = 0; batchIndex < totalBatches; batchIndex += 1) {
    const batch = recipientUids.slice(batchIndex * 10, (batchIndex + 1) * 10)
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ announcementId, recipientUids: batch, batchIndex, totalBatches }),
    })
    const result = await response.json().catch(() => ({}))
    if (!response.ok) {
      throw new Error(result.error || `The SMS API returned HTTP ${response.status}.`)
    }
    delivery = result.delivery
  }

  return {
    ...delivery,
    duplicatePhoneCount: (delivery?.duplicatePhoneCount || 0) + duplicatePhoneCount,
  }
}

export function normalizeSmsPhone(value) {
  let phone = String(value || "").replace(/[\s()-]/g, "")
  if (/^09\d{9}$/.test(phone)) phone = `+63${phone.slice(1)}`
  else if (/^639\d{9}$/.test(phone)) phone = `+${phone}`
  return /^\+639\d{9}$/.test(phone) ? phone : ""
}

export function subscribeToTeamChat(callback, onError) {
  const chatQuery = query(collection(db, "teamChatMessages"), orderBy("createdAt", "asc"))
  return onSnapshot(chatQuery, (snapshot) => {
    callback(snapshot.docs.map((chatDoc) => ({ id: chatDoc.id, ...chatDoc.data() })))
  }, onError)
}

export async function sendTeamChatMessage(text) {
  const user = auth.currentUser
  if (!user) throw new Error("You must be signed in to use team chat.")

  const profile = await getUserProfile(user.uid)
  if (!profile || !["admin", "staff"].includes(profile.role)) {
    throw new Error("Only administrators and staff can use team chat.")
  }

  const trimmedText = text.trim()
  if (!trimmedText || trimmedText.length > 1000) throw new Error("Message must be between 1 and 1000 characters.")

  return addDoc(collection(db, "teamChatMessages"), {
    authorUid: user.uid,
    authorName: profile.name || user.displayName || "Team member",
    authorRole: profile.role,
    barangay: profile.barangay || "",
    text: trimmedText,
    createdAt: serverTimestamp(),
  })
}

export async function deleteTeamChatMessage(messageId) {
  const user = auth.currentUser
  if (!user) throw new Error("You must be signed in to use team chat.")

  const profile = await getUserProfile(user.uid)
  if (!profile || !["admin", "staff"].includes(profile.role)) {
    throw new Error("Only administrators and staff can use team chat.")
  }

  return deleteDoc(doc(db, "teamChatMessages", messageId))
}

// Merges the general audience query with a barangay-scoped query so residents/staff
// only ever request documents their security rules allow (no partial-access list queries).
export function subscribeToAnnouncements(callback, audiences = null, barangayScope = null, onError = null) {
  const generalAudiences = audiences ? audiences.filter((audience) => !["barangay", "selected"].includes(audience)) : null
  const includeBarangay = Boolean(audiences && audiences.includes("barangay") && barangayScope)
  const includeSelected = Boolean(audiences && audiences.includes("selected") && auth.currentUser)

  let generalResults = []
  let barangayResults = []
  let selectedResults = []

  const emit = () => {
    const merged = [...new Map([...generalResults, ...barangayResults, ...selectedResults]
      .map((announcement) => [announcement.id, announcement])).values()]
      .sort((first, second) => (second.createdAt?.toMillis?.() || 0) - (first.createdAt?.toMillis?.() || 0))
    callback(merged)
  }

  const unsubscribers = []

  const generalQuery = !audiences
    ? query(collection(db, "announcements"), orderBy("createdAt", "desc"))
    : generalAudiences.length > 0
    ? query(collection(db, "announcements"), where("audience", generalAudiences.length === 1 ? "==" : "in", generalAudiences))
    : null

  if (generalQuery) {
    unsubscribers.push(onSnapshot(generalQuery, (snapshot) => {
      generalResults = snapshot.docs.map((announcementDoc) => ({ id: announcementDoc.id, ...announcementDoc.data() }))
      emit()
    }, (error) => {
      console.error("Error subscribing to announcements:", error)
      generalResults = []
      emit()
      onError?.(error)
    }))
  }

  if (includeBarangay) {
    const barangayQuery = query(
      collection(db, "announcements"),
      where("audience", "==", "barangay"),
      where("barangay", "==", barangayScope),
    )
    unsubscribers.push(onSnapshot(barangayQuery, (snapshot) => {
      barangayResults = snapshot.docs.map((announcementDoc) => ({ id: announcementDoc.id, ...announcementDoc.data() }))
      emit()
    }, (error) => {
      console.error("Error subscribing to barangay announcements:", error)
      barangayResults = []
      emit()
      onError?.(error)
    }))
  }

  if (includeSelected) {
    const uid = auth.currentUser.uid
    const updateSelectedResults = (index, snapshot) => {
      const results = snapshot.docs.map((announcementDoc) => ({ id: announcementDoc.id, ...announcementDoc.data() }))
      selectedResults[index] = results
      emit()
    }
    const selectedQueries = [
      query(collection(db, "announcements"), where("authorUid", "==", uid)),
      query(
        collection(db, "announcements"),
        where("audience", "==", "selected"),
        where("recipientUids", "array-contains", uid),
      ),
    ]
    selectedQueries.forEach((selectedQuery, index) => {
      unsubscribers.push(onSnapshot(selectedQuery, (snapshot) => updateSelectedResults(index, snapshot), (error) => {
        console.error("Error subscribing to selected-recipient announcements:", error)
        selectedResults[index] = []
        emit()
        onError?.(error)
      }))
    })
  }

  return () => unsubscribers.forEach((unsubscribe) => unsubscribe())
}

export function subscribeToDismissedAnnouncements(callback) {
  const user = auth.currentUser
  if (!user) {
    callback([])
    return () => {}
  }

  return onSnapshot(collection(db, "users", user.uid, "notificationDismissals"), (snapshot) => {
    callback(snapshot.docs.map((dismissal) => dismissal.id))
  }, (error) => {
    console.error("Error subscribing to dismissed announcements:", error)
    callback([])
  })
}

export async function dismissCurrentUserAnnouncement(announcementId) {
  const user = auth.currentUser
  if (!user) throw new Error("You must be signed in to delete a notification.")
  await setDoc(doc(db, "users", user.uid, "notificationDismissals", announcementId), {
    createdAt: serverTimestamp(),
  })
}

export async function deleteAnnouncement(announcementId) {
  const user = auth.currentUser
  if (!user) throw new Error("You must be signed in to delete a notification.")
  const profile = await getUserProfile(user.uid)
  if (profile?.role !== "admin") throw new Error("Only administrators can delete notifications.")
  await deleteDoc(doc(db, "announcements", announcementId))
}