import { useRef, useState, type ClipboardEvent, type FormEvent, type KeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowRight } from 'lucide-react'
import { Button, CheckboxField, TextField } from '../components/ui/FormControls'
import { api } from '../lib/api'

export function LoginWorkspace({ onError, twoFactorChallenge = false }: { onError: (message: string) => void; twoFactorChallenge?: boolean }) {
  const { t } = useTranslation()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [rememberMe, setRememberMe] = useState(true)
  const [busy, setBusy] = useState(false)
  const [requestingReset, setRequestingReset] = useState(false)
  const [resetRequested, setResetRequested] = useState(false)
  const [verificationCode, setVerificationCode] = useState('')
  const [verificationDigits, setVerificationDigits] = useState<string[]>(() => Array.from({ length: 6 }, () => ''))
  const [useBackupCode, setUseBackupCode] = useState(false)
  const verificationInputRefs = useRef<Array<HTMLInputElement | null>>([])
  const verificationSubmitting = useRef(false)
  const verifyTwoFactor = async (code: string, backupCode: boolean) => {
    const normalizedCode = backupCode ? code.trim() : code
    if (verificationSubmitting.current || (backupCode ? normalizedCode.length < 8 : normalizedCode.length !== 6)) return
    verificationSubmitting.current = true
    setBusy(true)
    onError('')
    try {
      const result = backupCode ? await api.auth.verifyBackupCode(normalizedCode) : await api.auth.verifyTotp(normalizedCode)
      if (result.error) {
        onError(t('userProfile.twoFactorVerifyFailed'))
        setVerificationDigits(Array.from({ length: 6 }, () => ''))
        setVerificationCode('')
        window.requestAnimationFrame(() => verificationInputRefs.current[0]?.focus())
      } else window.location.assign('/')
    } catch {
      onError(t('userProfile.twoFactorVerifyFailed'))
      setVerificationDigits(Array.from({ length: 6 }, () => ''))
      setVerificationCode('')
      window.requestAnimationFrame(() => verificationInputRefs.current[0]?.focus())
    } finally {
      setBusy(false)
      verificationSubmitting.current = false
    }
  }
  const updateVerificationDigit = (index: number, value: string) => {
    const entered = value.replace(/[^0-9]/g, '').slice(0, 6 - index)
    const next = [...verificationDigits]
    next[index] = entered[0] ?? ''
    for (let offset = 1; offset < entered.length; offset += 1) next[index + offset] = entered[offset]
    setVerificationDigits(next)
    onError('')
    if (entered && next.every(Boolean)) void verifyTwoFactor(next.join(''), false)
    else if (entered) verificationInputRefs.current[Math.min(index + entered.length, 5)]?.focus()
  }
  const pasteVerificationDigits = (index: number, event: ClipboardEvent<HTMLInputElement>) => {
    const pasted = event.clipboardData.getData('text').replace(/[^0-9]/g, '').slice(0, 6 - index)
    if (!pasted) return
    event.preventDefault()
    const next = [...verificationDigits]
    for (let offset = 0; offset < pasted.length; offset += 1) next[index + offset] = pasted[offset]
    setVerificationDigits(next)
    onError('')
    if (next.every(Boolean)) void verifyTwoFactor(next.join(''), false)
    else verificationInputRefs.current[Math.min(index + pasted.length, 5)]?.focus()
  }
  const handleVerificationKeyDown = (index: number, event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Backspace' && !verificationDigits[index] && index > 0) verificationInputRefs.current[index - 1]?.focus()
    if (event.key === 'ArrowLeft' && index > 0) verificationInputRefs.current[index - 1]?.focus()
    if (event.key === 'ArrowRight' && index < 5) verificationInputRefs.current[index + 1]?.focus()
  }
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (twoFactorChallenge) {
      await verifyTwoFactor(useBackupCode ? verificationCode : verificationDigits.join(''), useBackupCode)
      return
    }
    setBusy(true)
    onError('')
    try {
      if (requestingReset) {
        const result = await api.auth.requestPasswordReset({ email, redirectTo: `${window.location.origin}/reset-password` })
        if (result.error) onError(t('auth.resetRequestFailed'))
        else setResetRequested(true)
        return
      }
      const result = await api.auth.signInEmail({ email, password, rememberMe })
      if (result.error) onError(t('auth.failedSignIn'))
      else window.location.reload()
    } catch {
      onError(requestingReset ? t('auth.resetRequestFailed') : t('auth.failedSignIn'))
    } finally {
      setBusy(false)
    }
  }
  return <>
    <h1 id="access-title">{twoFactorChallenge ? t('userProfile.twoFactorChallengeTitle') : requestingReset ? t('auth.resetRequestTitle') : t('home.signInTitle')}</h1>
    <p className="muted">{twoFactorChallenge ? t('userProfile.twoFactorChallengeHint') : requestingReset ? t('auth.resetRequestHint') : t('home.signInHint')}</p>
    {twoFactorChallenge ? <form className="login-form" onSubmit={submit}>
      {useBackupCode ? <label>{t('userProfile.backupCode')}<TextField type="text" inputMode="text" autoComplete="one-time-code" value={verificationCode} onChange={(event) => setVerificationCode(event.target.value.replace(/[^a-zA-Z0-9-]/g, '').slice(0, 20))} required minLength={8} maxLength={20} /></label> : <div className="two-factor-code-field">
        <span>{t('userProfile.twoFactorCode')}</span>
        <div className="totp-code-grid" role="group" aria-label={t('userProfile.twoFactorCode')}>
          {verificationDigits.map((digit, index) => <TextField key={index} ref={(element) => { verificationInputRefs.current[index] = element }} className="totp-code-input" type="text" inputMode="numeric" autoComplete={index === 0 ? 'one-time-code' : 'off'} autoFocus={twoFactorChallenge && index === 0} aria-label={`${t('userProfile.twoFactorCode')} ${index + 1}`} value={digit} onChange={(event) => updateVerificationDigit(index, event.target.value)} onPaste={(event) => pasteVerificationDigits(index, event)} onKeyDown={(event) => handleVerificationKeyDown(index, event)} required maxLength={index === 0 ? 6 : 1} pattern="[0-9]" disabled={busy} />)}
        </div>
        <Button className="ui-visually-hidden" type="submit" disabled={busy}>{t('userProfile.twoFactorVerify')}</Button>
      </div>}
      {useBackupCode && <Button className="primary" disabled={busy || verificationCode.length < 8}>{busy ? t('common.loading') : t('userProfile.twoFactorVerify')}<ArrowRight size={16} /></Button>}
      <Button className="text-button" type="button" onClick={() => { setUseBackupCode((enabled) => !enabled); setVerificationCode(''); setVerificationDigits(Array.from({ length: 6 }, () => '')); onError('') }}>{t(useBackupCode ? 'userProfile.useAuthenticatorCode' : 'userProfile.useBackupCode')}</Button>
    </form> : requestingReset ? resetRequested ? <div className="auth-reset-confirmation" role="status">
      <p>{t('auth.resetRequestSent')}</p>
      <Button type="button" className="text-button" onClick={() => { setRequestingReset(false); setResetRequested(false); onError('') }}>{t('auth.backToSignIn')}</Button>
    </div> : <form className="login-form" onSubmit={submit}>
      <label>{t('common.email')}<TextField type="email" normalize="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} required /></label>
      <Button className="primary" disabled={busy}>{busy ? t('auth.sendingResetLink') : t('auth.sendResetLink')}<ArrowRight size={16} /></Button>
      <Button type="button" className="text-button" onClick={() => { setRequestingReset(false); onError('') }}>{t('auth.backToSignIn')}</Button>
    </form> : <form className="login-form" onSubmit={submit}>
      <label>{t('common.email')}<TextField type="email" normalize="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} required /></label>
      <label>{t('auth.password')}<TextField type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} required /></label>
      <div className="login-options"><label className="remember-option"><CheckboxField checked={rememberMe} onChange={(event) => setRememberMe(event.target.checked)} />{t('auth.rememberMe')}</label><Button type="button" className="text-button" onClick={() => { setRequestingReset(true); onError('') }}>{t('auth.forgotPassword')}</Button></div>
      <Button className="primary" disabled={busy}>{busy ? t('auth.signingIn') : t('auth.signIn')}<ArrowRight size={16} /></Button>
    </form>}
  </>
}
