import { useEffect, useState } from 'react'
import { requestOtp, verifyOtp } from '../api/client'
import { useAuth } from '../hooks'

export default function LoginPage() {
  const { loadUser } = useAuth()
  const [phone, setPhone] = useState('')
  const [code, setCode] = useState('')
  const [challenge, setChallenge] = useState(null)
  const [wait, setWait] = useState(0)
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (wait <= 0) return
    const timer = setTimeout(() => setWait(wait - 1), 1000)
    return () => clearTimeout(timer)
  }, [wait])

  async function run(task) {
    setBusy(true)
    setError(null)
    try {
      await task()
    } catch (e) {
      setError(e.message)
      if (e.details?.retryAfter) setWait(e.details.retryAfter)
    } finally {
      setBusy(false)
    }
  }
  const send = () => run(async () => {
    const result = await requestOtp(phone)
    setChallenge(result)
    setCode('')
    setWait(result.resendIn)
  })
  const verify = () => run(async () => {
    await verifyOtp(challenge.challengeId, code)
    await loadUser()
  })

  return (
    <main className="login">
      <div className="login-brand" aria-hidden="true">
        <span lang="te">సినిమా</span>
        <p>ALLU BABA</p>
      </div>
      <form className="login-form" onSubmit={(e) => { e.preventDefault(); if (challenge) verify(); else send() }}>
        <h1>Admin sign in</h1>
        {!challenge ? (
          <>
            <p>We’ll send a code to your WhatsApp.</p>
            <div className="field">
              <label htmlFor="phone">Mobile number</label>
              <input id="phone" type="tel" autoComplete="tel" autoFocus required value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="98765 43210" />
            </div>
            <button className="button primary wide" disabled={busy || wait > 0}>{busy ? 'Sending…' : wait > 0 ? `Try again in ${wait}s` : 'Send code'}</button>
          </>
        ) : (
          <>
            <p>Enter the 6-digit code sent to {phone}.</p>
            <div className="field">
              <label htmlFor="code">Code</label>
              <input id="code" className="code" inputMode="numeric" autoComplete="one-time-code" autoFocus required pattern="\d{6}" maxLength={6}
                value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} />
            </div>
            <button className="button primary wide" disabled={busy || code.length !== 6}>{busy ? 'Checking…' : 'Sign in'}</button>
            <div className="login-links">
              <button type="button" className="link" disabled={busy || wait > 0} onClick={send}>{wait > 0 ? `Send a new code in ${wait}s` : 'Send a new code'}</button>
              <button type="button" className="link" disabled={busy} onClick={() => { setChallenge(null); setError(null) }}>Change number</button>
            </div>
          </>
        )}
        {error && <p className="alert" role="alert">{error}</p>}
      </form>
    </main>
  )
}
