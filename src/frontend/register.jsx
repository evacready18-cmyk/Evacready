import { useState } from 'react'
import './login.css'
import { BARANGAYS } from './data/barangays'
import { uploadToCloudinary } from '../services/cloudinary'

function RegisterForm({ onSubmit, onBack, googleUser }) {
  const isGoogleCompletion = Boolean(googleUser)
  const [role, setRole] = useState('user')
  const [name, setName] = useState(googleUser?.displayName || '')
  const [email, setEmail] = useState(googleUser?.email || '')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [phone, setPhone] = useState('')
  const [age, setAge] = useState('')
  const [vulnerableSector, setVulnerableSector] = useState('')
  const [idNumber, setIdNumber] = useState('')
  const [idType, setIdType] = useState('')
  const [barangay, setBarangay] = useState('')
  const [idPhoto, setIdPhoto] = useState(null)
  const [isLoading, setIsLoading] = useState(false)
  const [acceptedTerms, setAcceptedTerms] = useState(false)

  const handleSubmit = async (e) => {
    e.preventDefault()
    if (!acceptedTerms) {
      alert('Please read and check the Privacy Notice and Terms of Use consent box before creating an account.')
      return
    }
    if (!name || !email || (!isGoogleCompletion && !password) || !age || !vulnerableSector || !barangay || !phone || !idType || !idNumber || !idPhoto) {
      alert('Please fill all required fields, including age, vulnerable sector, ID type, ID number, phone number, and ID photo.')
      return
    }
    const ageNumber = Number(age)
    if (!Number.isInteger(ageNumber) || ageNumber < 1 || ageNumber > 120) {
      alert('Please enter a valid age between 1 and 120.')
      return
    }
    if (!/^09\d{9}$/.test(phone) && !/^\+639\d{9}$/.test(phone)) {
      alert('Please enter a valid Philippine mobile number in 09XXXXXXXXX or +639XXXXXXXXX format.')
      return
    }
    if (!isGoogleCompletion && (password.length < 8 || !/[A-Z]/.test(password) || !/[^A-Za-z0-9]/.test(password))) {
      alert('Password must be at least 8 characters and contain an uppercase letter and a special character.')
      return
    }
    setIsLoading(true)
    try {
      const idPhotoUrl = await uploadToCloudinary(idPhoto)
      const payload = {
        role,
        name,
        email,
        ...(!isGoogleCompletion ? { password } : {}),
        age: ageNumber,
        vulnerableSector,
        barangay,
        phone,
        idType,
        idNumber,
        idPhotoUrl,
      }
      if (onSubmit) {
        const wasRegistered = await onSubmit(payload)
        if (!wasRegistered) return
      } else {
        alert('Registered: ' + JSON.stringify(payload))
      }
      setName('')
      setEmail('')
      setPassword('')
      setShowPassword(false)
      setPhone('')
      setAge('')
      setVulnerableSector('')
      setIdNumber('')
      setIdType('')
      setBarangay('')
      setIdPhoto(null)
      setRole('user')
      setAcceptedTerms(false)
    } catch (error) {
      alert(error.message || 'Unable to upload ID photo.')
    } finally {
      setIsLoading(false)
    }
  }

  const handlePhotoChange = (e) => {
    const file = e.target.files[0]
    if (file) {
      setIdPhoto(file)
    }
  }

  return (
    <div className="login-page">
      <div className="login-card register-card">
        <p className="homepage-eyebrow">EvacReady</p>
        <h1>{isGoogleCompletion ? 'Complete your account' : 'Create account'}</h1>
        <p className="register-intro">
          {isGoogleCompletion
            ? 'Your Google account is connected. Fill in the remaining details to finish setting up your resident account.'
            : 'Set up access for your role in the emergency response team.'}
        </p>
      <form className="register-form" onSubmit={handleSubmit}>
        <div className="login-field">
          <label htmlFor="email">Email</label>
          <input id="email" name="email" type="email" value={email} onChange={e => setEmail(e.target.value)} readOnly={isGoogleCompletion} required />
        </div>

        {!isGoogleCompletion && (
          <div className="login-field">
            <label htmlFor="role">Account type</label>
            <select id="role" name="role" value={role} onChange={e => setRole(e.target.value)} required>
              <option value="user">Resident</option>
            </select>
          </div>
        )}

        <div className="login-field">
          <label htmlFor="name">Full name</label>
          <input id="name" name="name" value={name} onChange={e => setName(e.target.value)} required />
        </div>

        {!isGoogleCompletion && (
        <div className="login-field">
          <label htmlFor="password">Password</label>
          <div className="password-input-wrap">
            <input
              id="password"
              name="password"
              type={showPassword ? 'text' : 'password'}
              value={password}
              onChange={e => setPassword(e.target.value)}
              minLength={8}
              pattern="(?=.*[A-Z])(?=.*[^A-Za-z0-9]).{8,}"
              title="Use at least 8 characters with one uppercase letter and one special character"
              required
            />
            <button
              type="button"
              className="password-toggle"
              onClick={() => setShowPassword(value => !value)}
              aria-label={showPassword ? 'Hide password' : 'Show password'}
            >
              {showPassword ? (
                <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" fill="currentColor" viewBox="0 0 16 16" aria-hidden="true">
                  <path d="M10.5 8a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0" />
                  <path d="M0 8s3-5.5 8-5.5S16 8 16 8s-3 5.5-8 5.5S0 8 0 8m8 3.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7" />
                </svg>
              ) : (
                <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" fill="currentColor" viewBox="0 0 16 16" aria-hidden="true">
                  <path d="m10.79 12.912-1.614-1.615a3.5 3.5 0 0 1-4.474-4.474l-2.06-2.06C.938 6.278 0 8 0 8s3 5.5 8 5.5a7 7 0 0 0 2.79-.588M5.21 3.088A7 7 0 0 1 8 2.5c5 0 8 5.5 8 5.5s-.939 1.721-2.641 3.238l-2.062-2.062a3.5 3.5 0 0 0-4.474-4.474z" />
                  <path d="M5.525 7.646a2.5 2.5 0 0 0 2.829 2.829zm4.95.708-2.829-2.83a2.5 2.5 0 0 1 2.829 2.829zm3.171 6-12-12 .708-.708 12 12z" />
                </svg>
              )}
            </button>
          </div>
        </div>
        )}

        <div className="login-field">
          <label htmlFor="phone">Phone number</label>
          <input id="phone" name="phone" type="tel" inputMode="tel" pattern="(09|\+639)[0-9]{9}" title="Use 09XXXXXXXXX or +639XXXXXXXXX format" placeholder="09XXXXXXXXX" value={phone} onChange={e => setPhone(e.target.value)} required />
        </div>

        <div className="login-field">
          <label htmlFor="age">Age</label>
          <input id="age" name="age" type="number" min="1" max="120" inputMode="numeric" value={age} onChange={e => setAge(e.target.value)} required />
        </div>

        <div className="login-field">
          <label htmlFor="vulnerableSector">Vulnerable sector</label>
          <select id="vulnerableSector" name="vulnerableSector" value={vulnerableSector} onChange={e => setVulnerableSector(e.target.value)} required>
            <option value="">Select vulnerable sector</option>
            <option value="None">None</option>
            <option value="Senior Citizen">Senior Citizen</option>
            <option value="Person with Disability">Person with Disability</option>
            <option value="Pregnant Woman">Pregnant Woman</option>
            <option value="Lactating Mother">Lactating Mother</option>
            <option value="Infant/Child">Infant/Child</option>
            <option value="Solo Parent">Solo Parent</option>
            <option value="Indigenous People">Indigenous People</option>
          </select>
        </div>

        <div className="login-field">
          <label htmlFor="idNumber">ID number</label>
          <input id="idNumber" name="idNumber" type="text" placeholder="Enter your ID number" value={idNumber} onChange={e => setIdNumber(e.target.value)} required />
        </div>

        <div className="login-field">
          <label htmlFor="idType">ID type</label>
          <select id="idType" name="idType" value={idType} onChange={e => setIdType(e.target.value)} required>
            <option value="">Select ID type</option>
            <option value="Philippine National ID">Philippine National ID</option>
            <option value="Driver's License">Driver&apos;s License</option>
            <option value="Passport">Passport</option>
            <option value="UMID">UMID</option>
            <option value="SSS ID">SSS ID</option>
            <option value="PhilHealth ID">PhilHealth ID</option>
            <option value="Postal ID">Postal ID</option>
            <option value="Voter's ID">Voter&apos;s ID</option>
            <option value="Barangay ID">Barangay ID</option>
            <option value="Other government-issued ID">Other government-issued ID</option>
          </select>
        </div>

        <div className="login-field">
          <label htmlFor="idPhoto">ID Photo</label>
          <input id="idPhoto" name="idPhoto" type="file" accept="image/*" onChange={handlePhotoChange} required />
          {idPhoto && <p style={{ fontSize: '12px', color: '#bfdbfe', marginTop: '4px' }}>Selected: {idPhoto.name}</p>}
        </div>

        <div className="login-field">
          <label htmlFor="barangay">Barangay</label>
          <select id="barangay" name="barangay" value={barangay} onChange={e => setBarangay(e.target.value)} required>
            <option value="">Select barangay</option>
            {BARANGAYS.map(b => (
              <option key={b} value={b}>{b}</option>
            ))}
          </select>
        </div>

        <button className="login-submit" type="submit" disabled={isLoading}>
          {isLoading
            ? (isGoogleCompletion ? 'Saving details...' : 'Creating account...')
            : (isGoogleCompletion ? 'Complete account' : 'Create account')}
        </button>
        <label className="legal-consent">
          <input
            type="checkbox"
            checked={acceptedTerms}
            onChange={e => setAcceptedTerms(e.target.checked)}
            required
          />
          <span>
            I have read and agree to the{' '}
            <a href="/privacy.html?from=register" target="_blank" rel="noopener noreferrer">Privacy Notice</a>
            {' '}and <a href="/terms.html?from=register" target="_blank" rel="noopener noreferrer">Terms of Use</a>.
            I understand that my personal data will be processed under the Data Privacy Act of 2012
            (Republic Act No. 10173).
          </span>
        </label>
        <button className="homepage-link secondary register-back" type="button" onClick={onBack}>
          {isGoogleCompletion ? 'Sign out' : 'Back to sign in'}
        </button>
      </form>
      </div>
    </div>
  )
}

export default RegisterForm
