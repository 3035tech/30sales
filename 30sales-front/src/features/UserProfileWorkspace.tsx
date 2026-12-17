import { useEffect, useState, type FormEvent, type KeyboardEvent } from 'react'
import { CalendarDays, KeyRound, ShieldCheck, UserRound } from 'lucide-react'
import QRCode from 'react-qr-code'
import { useTranslation } from 'react-i18next'
import { Button, TextField } from '../components/ui/FormControls'
import { Tabs } from '../components/ui/TabList'
import { WorkspaceState } from '../components/ui/WorkspaceState'
import { api } from '../lib/api'
import './UserProfileWorkspace.css'

type ProfileUser = { name: string; email: string }
type ProfileTab = 'details' | 'password' | 'security' | 'integrations'
const PROFILE_TABS: readonly ProfileTab[] = ['details', 'password', 'security', 'integrations']

export function UserProfileWorkspace({ user, onUserNameUpdated }: { user: ProfileUser; onUserNameUpdated: (name: string) => void }) {
  const { t } = useTranslation()
  const [name, setName] = useState(user.name)
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [enablePassword, setEnablePassword] = useState('')
  const [disablePassword, setDisablePassword] = useState('')
  const [twoFactorEnabled, setTwoFactorEnabled] = useState<boolean | null>(null)
  const [twoFactorUri, setTwoFactorUri] = useState('')
  const [twoFactorCode, setTwoFactorCode] = useState('')
  const [backupCodes, setBackupCodes] = useState<string[]>([])
  const [activeTab, setActiveTab] = useState<ProfileTab>('details')
  const [busy, setBusy] = useState(false)
  const [profileMessage, setProfileMessage] = useState('')
  const [passwordMessage, setPasswordMessage] = useState('')
  const [profileMessageIsError, setProfileMessageIsError] = useState(false)
  const [passwordMessageIsError, setPasswordMessageIsError] = useState(false)
  const [securityMessage, setSecurityMessage] = useState('')
  const [loadFailed, setLoadFailed] = useState(false)
  const [passwordConfirmationError, setPasswordConfirmationError] = useState('')
  const [backupCodesCopied, setBackupCodesCopied] = useState(false)
  const [googleStatus, setGoogleStatus] = useState<{ configured: boolean; connected: boolean; canCreateMeet: boolean; canScheduleMeeting: boolean; email: string | null } | null>(null)
  const [googleBusy, setGoogleBusy] = useState(false)
  const [googleMessage, setGoogleMessage] = useState('')
  const [googleMessageError, setGoogleMessageError] = useState(false)

  useEffect(() => {
    let active = true
    api.auth.getAccountSession().then((result) => {
      if (active && !result.error) setTwoFactorEnabled(Boolean(result.data?.user.twoFactorEnabled))
      else if (active) setLoadFailed(true)
    }).catch(() => { if (active) setLoadFailed(true) })
    return () => { active = false }
  }, [])

  useEffect(() => {
    let active = true
    api.googleCalendar.status().then((status) => { if (active) setGoogleStatus(status) }).catch(() => { if (active) setGoogleMessage(t('userProfile.googleLoadFailed')) })
    const query = window.location.hash.split('?')[1]
    const result = new URLSearchParams(query).get('googleIntegration')
    if (result === 'connected' || result === 'failed') {
      setActiveTab('integrations')
      setGoogleMessage(result === 'connected' ? t('userProfile.googleConnected') : t('userProfile.googleConnectFailed'))
      setGoogleMessageError(result === 'failed')
      window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}#/settings/profile`)
    }
    return () => { active = false }
  }, [t])

  const connectGoogleCalendar = async () => {
    setGoogleBusy(true)
    setGoogleMessage('')
    try {
      const { authorizationUrl } = await api.googleCalendar.authorization()
      window.location.assign(authorizationUrl)
    } catch {
      setGoogleMessageError(true)
      setGoogleMessage(t('userProfile.googleConnectFailed'))
      setGoogleBusy(false)
    }
  }

  const disconnectGoogleCalendar = async () => {
    setGoogleBusy(true)
    setGoogleMessage('')
    try {
      await api.googleCalendar.disconnect()
      setGoogleStatus((status) => status ? { ...status, connected: false, email: null } : status)
      setGoogleMessage(t('userProfile.googleDisconnected'))
      setGoogleMessageError(false)
    } catch {
      setGoogleMessageError(true)
      setGoogleMessage(t('userProfile.googleDisconnectFailed'))
    } finally { setGoogleBusy(false) }
  }

  const activateTab = (tab: ProfileTab) => {
    setActiveTab(tab)
    window.requestAnimationFrame(() => document.getElementById(`user-profile-tab-${tab}`)?.focus())
  }

  const handleTabKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const currentIndex = PROFILE_TABS.indexOf(activeTab)
    let nextTab: ProfileTab | undefined
    if (event.key === 'ArrowRight') nextTab = PROFILE_TABS[(currentIndex + 1) % PROFILE_TABS.length]
    else if (event.key === 'ArrowLeft') nextTab = PROFILE_TABS[(currentIndex - 1 + PROFILE_TABS.length) % PROFILE_TABS.length]
    else if (event.key === 'Home') nextTab = PROFILE_TABS[0]
    else if (event.key === 'End') nextTab = PROFILE_TABS[PROFILE_TABS.length - 1]
    if (!nextTab) return
    event.preventDefault()
    activateTab(nextTab)
  }

  const saveProfile = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setBusy(true)
    setProfileMessage('')
    try {
      const updatedName = name.trim()
      const result = await api.auth.updateAccountName(updatedName)
      setProfileMessageIsError(Boolean(result.error))
      setProfileMessage(result.error ? t('userProfile.profileSaveFailed') : t('userProfile.profileSaved'))
      if (!result.error) onUserNameUpdated(updatedName)
    } catch {
      setProfileMessageIsError(true)
      setProfileMessage(t('userProfile.profileSaveFailed'))
    } finally {
      setBusy(false)
    }
  }

  const savePassword = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setPasswordMessage('')
    if (newPassword !== confirmPassword) {
      setPasswordMessageIsError(true)
      setPasswordConfirmationError(t('userProfile.passwordMismatch'))
      return
    }
    setPasswordConfirmationError('')
    setBusy(true)
    try {
      const result = await api.auth.changePassword({ currentPassword, newPassword })
      setPasswordMessageIsError(Boolean(result.error))
      setPasswordMessage(result.error ? t('userProfile.passwordChangeFailed') : t('userProfile.passwordChanged'))
      if (!result.error) {
        setCurrentPassword('')
        setNewPassword('')
        setConfirmPassword('')
      }
    } catch {
      setPasswordMessageIsError(true)
      setPasswordMessage(t('userProfile.passwordChangeFailed'))
    } finally {
      setBusy(false)
    }
  }

  const startTwoFactor = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setBusy(true)
    setSecurityMessage('')
    setBackupCodesCopied(false)
    try {
      const result = await api.auth.enableTotp(enablePassword)
      if (result.error || !result.data || !('totpURI' in result.data)) {
        setSecurityMessage(t('userProfile.twoFactorEnableFailed'))
      } else {
        setTwoFactorUri(result.data.totpURI)
        setBackupCodes(result.data.backupCodes)
        setEnablePassword('')
      }
    } catch {
      setSecurityMessage(t('userProfile.twoFactorEnableFailed'))
    } finally {
      setBusy(false)
    }
  }

  const confirmTwoFactor = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setBusy(true)
    setSecurityMessage('')
    try {
      const result = await api.auth.verifyTotp(twoFactorCode)
      if (result.error) setSecurityMessage(t('userProfile.twoFactorVerifyFailed'))
      else {
        setTwoFactorEnabled(true)
        setTwoFactorUri('')
        setTwoFactorCode('')
      }
    } catch {
      setSecurityMessage(t('userProfile.twoFactorVerifyFailed'))
    } finally {
      setBusy(false)
    }
  }

  const disableTwoFactor = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setBusy(true)
    setSecurityMessage('')
    try {
      const result = await api.auth.disableTotp(disablePassword)
      if (result.error) setSecurityMessage(t('userProfile.twoFactorDisableFailed'))
      else {
        setTwoFactorEnabled(false)
        setDisablePassword('')
        setBackupCodes([])
        setBackupCodesCopied(false)
      }
    } catch {
      setSecurityMessage(t('userProfile.twoFactorDisableFailed'))
    } finally {
      setBusy(false)
    }
  }

  const copyBackupCodes = async () => {
    try {
      await navigator.clipboard.writeText(backupCodes.join('\n'))
      setBackupCodesCopied(true)
    } catch {
      setSecurityMessage(t('userProfile.backupCodesCopyFailed'))
    }
  }

  return <div className="user-profile-workspace">
    <header className="workspace-heading">
      <div>
        <p className="eyebrow">{t('userProfile.eyebrow')}</p>
        <h1>{t('userProfile.title')}</h1>
        <p className="muted">{t('userProfile.description')}</p>
      </div>
    </header>

    <Tabs className="user-profile-tabs" aria-label={t('userProfile.sections')} onKeyDown={handleTabKeyDown}>
      {PROFILE_TABS.map((tab) => <Button
        key={tab}
        id={`user-profile-tab-${tab}`}
        type="button"
        role="tab"
        aria-selected={activeTab === tab}
        aria-controls="user-profile-panel"
        tabIndex={activeTab === tab ? 0 : -1}
        onClick={() => setActiveTab(tab)}
      >
        {tab === 'details' ? <UserRound size={16} aria-hidden="true" /> : tab === 'password' ? <KeyRound size={16} aria-hidden="true" /> : tab === 'security' ? <ShieldCheck size={16} aria-hidden="true" /> : <CalendarDays size={16} aria-hidden="true" />}
        {t(`userProfile.tabs.${tab}`)}
      </Button>)}
    </Tabs>

    <section className="user-profile-panel" id="user-profile-panel" role="tabpanel" aria-labelledby={`user-profile-tab-${activeTab}`} tabIndex={0}>
      {activeTab === 'details' && <>
        <div className="user-profile-section-heading">
          <h2>{t('userProfile.personalInfo')}</h2>
          <p>{t('userProfile.personalInfoHint')}</p>
        </div>
        <form className="user-profile-form" onSubmit={saveProfile}>
          <label>{t('userProfile.name')}<TextField autoComplete="name" value={name} onChange={(event) => setName(event.target.value)} required maxLength={120} /></label>
          <label>{t('userProfile.email')}<TextField type="email" autoComplete="email" value={user.email} readOnly hint={t('userProfile.emailChangeHint')} /></label>
          <div className="user-profile-actions">
            <Button variant="primary" disabled={busy || !name.trim()}>{t('userProfile.saveProfile')}</Button>
            {profileMessage && <p role={profileMessageIsError ? 'alert' : 'status'}>{profileMessage}</p>}
          </div>
        </form>
      </>}

      {activeTab === 'password' && <>
        <div className="user-profile-section-heading">
          <h2>{t('userProfile.changePassword')}</h2>
          <p>{t('userProfile.changePasswordHint')}</p>
        </div>
        <form className="user-profile-form password-form" onSubmit={savePassword}>
          <label>{t('userProfile.currentPassword')}<TextField type="password" autoComplete="current-password" value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} required /></label>
          <label>{t('userProfile.newPassword')}<TextField type="password" autoComplete="new-password" value={newPassword} onChange={(event) => { setNewPassword(event.target.value); setPasswordConfirmationError('') }} required minLength={8} /></label>
          <label>{t('userProfile.confirmPassword')}<TextField type="password" autoComplete="new-password" value={confirmPassword} onChange={(event) => { setConfirmPassword(event.target.value); setPasswordConfirmationError('') }} error={passwordConfirmationError} required minLength={8} /></label>
          <div className="user-profile-actions">
            <Button variant="primary" disabled={busy}>{t('userProfile.updatePassword')}</Button>
            {passwordMessage && <p role={passwordMessageIsError ? 'alert' : 'status'}>{passwordMessage}</p>}
          </div>
        </form>
      </>}

      {activeTab === 'security' && <>
        <div className="user-profile-section-heading">
          <h2>{t('userProfile.security')}</h2>
          <p>{t('userProfile.securityHint')}</p>
        </div>
        {loadFailed ? <WorkspaceState kind="error" compact message={t('userProfile.securityLoadFailed')} />
          : twoFactorEnabled === null ? <div className="user-profile-form upr-sk-fields" aria-hidden="true"><span className="skeleton upr-sk-field" /><span className="skeleton upr-sk-field" /><span className="skeleton upr-sk-btn-row" /></div>
            : twoFactorEnabled ? <div className="user-profile-security-content">
              <p className="user-profile-status"><ShieldCheck size={17} aria-hidden="true" />{t('userProfile.twoFactorActive')}</p>
              {backupCodes.length > 0 && <aside className="two-factor-backup-codes">
                <div><strong>{t('userProfile.backupCodesTitle')}</strong><p>{t('userProfile.backupCodesHint')}</p></div>
                <code>{backupCodes.join(' · ')}</code>
                <div className="user-profile-actions">
                  <Button type="button" onClick={() => void copyBackupCodes()}>{backupCodesCopied ? t('userProfile.backupCodesCopied') : t('userProfile.copyBackupCodes')}</Button>
                  <Button type="button" onClick={() => setBackupCodes([])}>{t('userProfile.backupCodesSaved')}</Button>
                </div>
              </aside>}
              <form onSubmit={disableTwoFactor} className="user-profile-form disable-two-factor-form">
                <label>{t('userProfile.currentPassword')}<TextField type="password" autoComplete="current-password" value={disablePassword} onChange={(event) => setDisablePassword(event.target.value)} required /></label>
                <div className="user-profile-actions"><Button type="submit" disabled={busy}>{t('userProfile.disableTwoFactor')}</Button></div>
              </form>
            </div>
              : twoFactorUri ? <div className="two-factor-setup">
                <div className="two-factor-setup-instructions">
                  <div className="two-factor-qr"><QRCode value={twoFactorUri} size={184} title={t('userProfile.qrCodeLabel')} /></div>
                  <p>{t('userProfile.qrCodeHint')}</p>
                </div>
                <form className="user-profile-form" onSubmit={confirmTwoFactor}>
                  <label>{t('userProfile.twoFactorCode')}<TextField type="text" inputMode="numeric" autoComplete="one-time-code" value={twoFactorCode} onChange={(event) => setTwoFactorCode(event.target.value.replace(/[^0-9]/g, '').slice(0, 6))} required minLength={6} maxLength={6} /></label>
                  <div className="user-profile-actions"><Button variant="primary" type="submit" disabled={busy || twoFactorCode.length !== 6}>{t('userProfile.confirmTwoFactor')}</Button></div>
                </form>
              </div> : <form className="user-profile-form enable-two-factor-form" onSubmit={startTwoFactor}>
                <label>{t('userProfile.currentPassword')}<TextField type="password" autoComplete="current-password" value={enablePassword} onChange={(event) => setEnablePassword(event.target.value)} required /></label>
                <div className="user-profile-actions"><Button variant="primary" type="submit" disabled={busy || !enablePassword}>{t('userProfile.enableTwoFactor')}</Button></div>
              </form>}
        {securityMessage && <p className="user-profile-feedback" role="alert">{securityMessage}</p>}
      </>}

      {activeTab === 'integrations' && <>
        <div className="user-profile-section-heading">
          <h2>{t('userProfile.googleTitle')}</h2>
          <p>{t('userProfile.googleHint')}</p>
        </div>
        {googleStatus === null ? <div className="upr-sk-integration" aria-hidden="true"><span className="skeleton upr-sk-status" /><span className="skeleton upr-sk-btn" /></div> : <div className="user-profile-security-content">
          {!googleStatus.configured ? <WorkspaceState kind="empty" compact message={t('userProfile.googleNotConfigured')} /> : googleStatus.connected ? <>
            <p className="user-profile-status"><CalendarDays size={17} aria-hidden="true" />{t('userProfile.googleConnectedAs', { email: googleStatus.email ?? '' })}</p>
            {(!googleStatus.canCreateMeet || !googleStatus.canScheduleMeeting) && <p>{t('userProfile.googleMeetPermissionMissing')}</p>}
            <div className="user-profile-actions">{!googleStatus.canCreateMeet && <Button variant="primary" type="button" disabled={googleBusy} onClick={() => void connectGoogleCalendar()}>{googleBusy ? t('userProfile.googleConnecting') : t('userProfile.googleAuthorizeMeet')}</Button>}<Button type="button" disabled={googleBusy} onClick={() => void disconnectGoogleCalendar()}>{t('userProfile.googleDisconnect')}</Button></div>
          </> : <div className="user-profile-actions"><Button variant="primary" type="button" disabled={googleBusy} onClick={() => void connectGoogleCalendar()}>{googleBusy ? t('userProfile.googleConnecting') : t('userProfile.googleConnect')}</Button></div>}
          {googleMessage && <p className="user-profile-feedback" role={googleMessageError ? 'alert' : 'status'}>{googleMessage}</p>}
        </div>}
      </>}
    </section>
  </div>
}
