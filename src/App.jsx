import './App.css'
import { useState, useEffect } from 'react'
import Sidebar from './frontend/admin/js/sidebar.js'
import LoginHomepage from './frontend/login.jsx'
import RegisterForm from './frontend/register.jsx'
import Home from './frontend/admin/js/home.js'
import AlertPage from './frontend/admin/js/alert.js'
import EvacManagePage from './frontend/admin/js/evacmanage.jsx'
import EvacuationCenterPage from './frontend/admin/js/evacuationcenter.jsx'
import ReportPage from './frontend/admin/js/report.jsx'
import SettingsPage from './frontend/admin/js/settings.jsx'
import UserManagementPage from './frontend/admin/js/usermanagement.js'
import FloodPronePage from './frontend/admin/js/flood-prone.jsx'
import { registerWithEmailPassword, signInWithEmailPassword, signOutUser, onAuthStateChanged, signInWithGoogle, getUserProfile, setCurrentStaffStatus, subscribeToUserProfile, completeGoogleResidentProfile } from './services/firebase.js'
import StaffSidebar from './frontend/staff/js/sidebar.jsx'
import StaffSection from './frontend/staff/js/section.jsx'
import UserSidebar from './frontend/user/js/sidebar.jsx'
import UserSection from './frontend/user/js/section.jsx'
import TeamChat from './frontend/team-chat.jsx'

const ADMIN_PAGES = new Set([
  'admin-dashboard', 'home', 'dashboard', 'flood-prone', 'evacuationcenter-add',
  'notifications', 'usermanagement', 'alert', 'evacmanage', 'evacuationcenter',
  'report', 'settings',
])

function isGoogleProfileIncomplete(profile) {
  return !profile?.name ||
    !profile?.phone ||
    !Number.isInteger(profile?.age) ||
    !profile?.vulnerableSector ||
    !profile?.barangay ||
    !profile?.idType ||
    !profile?.idNumber ||
    !profile?.idPhotoUrl
}

function App() {
  const initialView = new URLSearchParams(window.location.search).get('view')
  const [page, setPage] = useState(initialView === 'register' ? 'register' : 'login')
  const [isInitializing, setIsInitializing] = useState(true)
  const [staffBarangay, setStaffBarangay] = useState('')
  const [currentUid, setCurrentUid] = useState('')
  const [isResidentVerified, setIsResidentVerified] = useState(false)
  const [googleUser, setGoogleUser] = useState(null)

  const getAdminPage = (uid) => {
    try {
      const savedPage = window.localStorage.getItem(`evacready-admin-page:${uid}`)
      return ADMIN_PAGES.has(savedPage) ? savedPage : 'admin-dashboard'
    } catch {
      return 'admin-dashboard'
    }
  }

  useEffect(() => {
    if (!isInitializing && currentUid && ADMIN_PAGES.has(page)) {
      try {
        window.localStorage.setItem(`evacready-admin-page:${currentUid}`, page)
      } catch {
        // Keep navigation functional when browser storage is unavailable.
      }
    }
  }, [currentUid, isInitializing, page])

  useEffect(() => {
    try {
      const savedSettings = JSON.parse(window.localStorage.getItem('evacready-settings') || '{}')
      document.documentElement.classList.toggle('evacready-dark-mode', Boolean(savedSettings.darkMode))
    } catch {
      document.documentElement.classList.remove('evacready-dark-mode')
    }
  }, [])

  // Keeps staffBarangay in sync with Firestore in real time, so an admin correcting
  // a staff member's barangay takes effect immediately without a re-login.
  useEffect(() => {
    if (!currentUid) return undefined
    const unsubscribe = subscribeToUserProfile(currentUid, (profile) => {
      if (profile && profile.role === 'staff') {
        setStaffBarangay(profile.barangay || '')
      }
      if (profile?.role === 'user') {
        const verified = Boolean(profile.verified)
        setIsResidentVerified(verified)
        if (profile.provider === 'google' && isGoogleProfileIncomplete(profile)) {
          setPage('google-profile-completion')
        } else if (!verified) {
          setPage('user-information')
        }
      }
    })
    return unsubscribe
  }, [currentUid])

  // Resolves role/barangay from the Firestore profile (authoritative, cross-device),
  // falling back to the localStorage values used for legacy/manually-created accounts.
  // Profile creation remains in the sign-in providers, avoiding a competing write
  // while an email registration is still saving its complete resident profile.
  const resolveRoleAndBarangay = async (uid, email) => {
    const emailKey = `evacready-role:${(email || '').trim().toLowerCase()}`
    let role = window.localStorage.getItem(emailKey) || 'user'
    let barangay = window.localStorage.getItem(`${emailKey}-barangay`) || ''
    let verified = false
    let profile = null
    try {
      profile = await getUserProfile(uid)
      if (profile) {
        role = profile.role || role
        barangay = profile.barangay || barangay
        verified = Boolean(profile.verified)
      }
    } catch (error) {
      console.error('Error loading user profile:', error)
    }
    return { role: String(role).trim().toLowerCase(), barangay, verified, profile }
  }

  useEffect(() => {
    // Check if user is already logged in on app mount
    const unsubscribe = onAuthStateChanged((user) => {
      if (user) {
        // User is logged in, restore their session
        setCurrentUid(user.uid)
        setGoogleUser(user.providerData.some((provider) => provider.providerId === 'google.com') ? user : null)
        resolveRoleAndBarangay(user.uid, user.email || '').then(({ role, barangay, verified, profile }) => {
          setIsResidentVerified(verified)
          if (role === 'staff') setStaffBarangay(barangay)
          setPage(role === 'staff'
            ? 'staff-evacuees'
            : role === 'user'
              ? (profile?.provider === 'google' && isGoogleProfileIncomplete(profile) ? 'google-profile-completion' : 'user-information')
              : getAdminPage(user.uid))
          setIsInitializing(false)
        })
      } else {
        // User is not logged in
        setCurrentUid('')
        setGoogleUser(null)
        setIsResidentVerified(false)
        const requestedView = new URLSearchParams(window.location.search).get('view')
        setPage(requestedView === 'register' ? 'register' : 'login')
        setIsInitializing(false)
      }
    })
    return unsubscribe
  }, [])

  const handleLogin = async ({ email, password }) => {
    try {
      const user = await signInWithEmailPassword(email, password)
      window.history.replaceState({}, '', '/')
      setCurrentUid(user.uid)
      const { role, barangay, verified } = await resolveRoleAndBarangay(user.uid, email)
      setIsResidentVerified(verified)
      if (role === 'staff') setStaffBarangay(barangay)
      setPage(role === 'staff' ? 'staff-evacuees' : role === 'user' ? 'user-information' : getAdminPage(user.uid))
      return true
    } catch (error) {
      alert(['auth/invalid-credential', 'auth/wrong-password', 'auth/user-not-found'].includes(error.code)
        ? 'Invalid email or password. Confirm this account exists in Firebase Authentication. Admin access also requires a Firestore user profile with the admin role.'
        : error.message)
      return false
    }
  }

  const handleRegister = async (payload) => {
    const emailKey = `evacready-role:${payload.email.trim().toLowerCase()}`
    window.localStorage.setItem(emailKey, payload.role)
    try {
      const user = await registerWithEmailPassword(payload)
      window.history.replaceState({}, '', '/')
      setCurrentUid(user.uid)
      setIsResidentVerified(false)
      if (payload.role === 'staff') {
        setStaffBarangay(payload.barangay)
        setPage('staff-evacuees')
      } else if (payload.role === 'admin') {
        setPage('admin-dashboard')
      } else {
        setPage('user-information')
      }
      return true
    } catch (error) {
      alert(error.message)
      return false
    }
  }

  const handleGoogleLogin = async () => {
    try {
      const user = await signInWithGoogle()
      window.history.replaceState({}, '', '/')
      const email = (user.email || '').trim().toLowerCase()
      setCurrentUid(user.uid)
      setGoogleUser(user)
      const { role, barangay, verified, profile } = await resolveRoleAndBarangay(user.uid, email)
      setIsResidentVerified(verified)
      if (role === 'staff') setStaffBarangay(barangay)
      setPage(role === 'staff'
        ? 'staff-evacuees'
        : role === 'user'
          ? (profile?.provider === 'google' && isGoogleProfileIncomplete(profile) ? 'google-profile-completion' : 'user-information')
          : getAdminPage(user.uid))
    } catch (error) {
      if (error.code === 'auth/popup-closed-by-user') {
        // User closed the popup, do nothing
      } else if (error.code === 'auth/network-request-failed') {
        alert('Network error. Please check your connection.')
      } else {
        alert(error.message)
      }
    }
  }

  const handleGoogleProfileComplete = async (profileDetails) => {
    try {
      await completeGoogleResidentProfile(profileDetails)
      setIsResidentVerified(false)
      setPage('user-information')
      return true
    } catch (error) {
      alert(error.message || 'Unable to save your resident profile.')
      return false
    }
  }

  const handleLogout = async () => {
    try {
      if (page.startsWith('staff-')) await setCurrentStaffStatus('Inactive')
      await signOutUser()
      setIsResidentVerified(false)
      setPage('login')
    } catch (error) {
      alert(error.message)
    }
  }

  const handleUserNavigate = (nextPage) => {
    if (!isResidentVerified && nextPage !== 'user-information') {
      setPage('user-information')
      return
    }
    setPage(nextPage)
  }

  const renderPage = () => {
    if (page === 'login') {
      return <LoginHomepage onContinue={handleLogin} onCreateAccount={() => setPage('register')} onGoogleAccount={handleGoogleLogin} />
    }
    if (page === 'register') {
      return <RegisterForm onSubmit={handleRegister} onBack={() => setPage('login')} />
    }
    if (page === 'google-profile-completion') {
      return <RegisterForm googleUser={googleUser} onSubmit={handleGoogleProfileComplete} onBack={handleLogout} />
    }
    if (page === 'admin-dashboard' || page === 'home' || page === 'dashboard') return <Home navigate={setPage} onLogout={handleLogout} />
    if (page === 'flood-prone') return <FloodPronePage />
    if (page === 'evacuationcenter-add') return <EvacuationCenterPage openAddCenter />
    if (page === 'notifications') return <AlertPage notificationsOnly canDeleteNotifications />
    if (page === 'usermanagement') return <UserManagementPage allowedRole="Staff" />
    if (page.startsWith('user-')) return <UserSection page={page} currentUid={currentUid} />
    if (page === 'staff-evacuees') return <EvacManagePage barangay={staffBarangay} />
    if (page === 'staff-usermanagement') return <UserManagementPage allowedRole="User" barangay={staffBarangay} />
    if (page === 'staff-alert') return <AlertPage audienceFilter={['staff', 'evacuees', 'all', 'barangay', 'selected']} barangayScope={staffBarangay} />
    if (page === 'staff-notifications') return <AlertPage notificationsOnly audienceFilter={['staff', 'evacuees', 'all', 'barangay', 'selected']} barangayScope={staffBarangay} />
    if (page === 'staff-evacuation-center') return <EvacuationCenterPage />
    if (page === 'staff-report') return <ReportPage barangay={staffBarangay} />
    if (page === 'staff-settings') return <SettingsPage />
    if (page.startsWith('staff-')) return <StaffSection page={page} />
    if (page === 'alert') return <AlertPage />
    if (page === 'evacmanage') return <EvacManagePage />
    if (page === 'evacuationcenter') return <EvacuationCenterPage />
    if (page === 'report') return <ReportPage />
    if (page === 'settings') return <SettingsPage />
    return <div>Page not found</div>
  }

  // Show loading indicator while checking authentication state
  if (isInitializing) {
    return (
      <div style={{
        minHeight: '100vh',
        display: 'flex',
        justifyContent: 'center',
        alignItems: 'center',
        background: 'linear-gradient(135deg, #0f172a 0%, #1d4ed8 45%, #4f46e5 100%)'
      }}>
        <div style={{
          textAlign: 'center',
          color: '#ffffff'
        }}>
          <div style={{
            width: '40px',
            height: '40px',
            border: '3px solid rgba(255, 255, 255, 0.3)',
            borderTop: '3px solid #ffffff',
            borderRadius: '50%',
            animation: 'spin 1s linear infinite',
            margin: '0 auto 16px'
          }}></div>
          <p>Loading...</p>
          <style>{`
            @keyframes spin {
              to { transform: rotate(360deg); }
            }
          `}</style>
        </div>
      </div>
    )
  }

  if (page === 'login' || page === 'register' || page === 'google-profile-completion') {
    return renderPage()
  }

  const isStaff = page.startsWith('staff-')
  const isUser = page.startsWith('user-')

  return (
    <div className={`app-shell${isStaff ? ' staff-shell' : ''}${isUser ? ' user-shell' : ''}`}>
      {isStaff ? (
        <StaffSidebar current={page} navigate={setPage} onLogout={handleLogout} />
      ) : isUser ? (
        <UserSidebar current={page} currentUid={currentUid} navigate={handleUserNavigate} onLogout={handleLogout} isVerified={isResidentVerified} />
      ) : (
        <Sidebar current={page} navigate={setPage} onLogout={handleLogout} />
      )}
      <main className="main-content">{renderPage()}</main>
      {(isStaff || (!isStaff && !isUser)) && <TeamChat />}
    </div>
  )
}

export default App
