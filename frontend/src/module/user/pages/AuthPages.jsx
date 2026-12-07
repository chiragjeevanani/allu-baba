import { isMobile, phoneDigits } from '@app/lib/phone'
import { useEffect, useRef, useState } from 'react'
import { Navigate, useSearchParams } from 'react-router-dom'
import { api, verifyOtp } from '../api/client'
import { GoldCard, Logo } from '../components/brand'
import { CodeField, LanguageChoice } from '../components/shared'
import { Button, Icon, Notice, Press, Row, Txt } from '../components/ui'
import { useApp } from '../context/appContext'
import { useAction, useCountdown, useErrorText } from '../hooks'
import { safeNext } from '../utils'

// The login screen from the client's Excel sheet. Matches LoginScreen in mobile/src/screens/AuthScreens.js.

/** Up to four pictures from the admin panel slide by at the top of the login screen. */
function LoginBanners() {
  const { banners } = useApp()
  const slides = banners.filter((b) => b.placement === 'login' && b.image_url).slice(0, 4)
  const [index, setIndex] = useState(0)
  const track = useRef(null)
  useEffect(() => {
    if (slides.length < 2 || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return undefined
    const timer = setTimeout(() => {
      const next = (index + 1) % slides.length
      track.current?.scrollTo({ left: next * track.current.clientWidth, behavior: 'smooth' })
      setIndex(next)
    }, 4000)
    return () => clearTimeout(timer)
  }, [index, slides.length])
  if (!slides.length) return <div className="login-banner login-banner-empty"><Logo size={52} /></div>
  return (
    <div className="login-banner">
      <div className="login-track" ref={track} onScroll={(e) => setIndex(Math.round(e.currentTarget.scrollLeft / e.currentTarget.clientWidth))}>
        {slides.map((b) => <img key={b.id} src={b.image_url} alt={b.title} />)}
      </div>
      <span className="dots login-dots">{slides.map((b, i) => <span key={b.id} className={`dot${i === index ? ' dot-on' : ''}`} />)}</span>
    </div>
  )
}

export function LoginPage() {
  const { t, signedIn, status } = useApp()
  const [params] = useSearchParams()
  const errorText = useErrorText()
  const phoneInput = useRef(null)
  const [phone, setPhone] = useState('')
  // Create Account uses the same code sign-in: a new number gets a new account, then the registration form.
  const [creating, setCreating] = useState(false)
  const [code, setCode] = useState('')
  const [challenge, setChallenge] = useState(null)
  const [wait, setWait] = useCountdown()

  const verify = useAction(() => verifyOtp(challenge.challengeId, code), { quiet: true, onSuccess: signedIn })
  const send = useAction(() => api.post('/auth/otp/request', { phone }), {
    quiet: true,
    onSuccess: (result) => {
      setChallenge(result)
      setCode('')
      setWait(result.resendIn)
      verify.reset()
    },
  })
  const sendAgain = () => send.mutate(undefined, { onError: (e) => e.details?.retryAfter && setWait(e.details.retryAfter) })
  const error = send.error ?? verify.error

  // Once signed in, this returns them to the page they came from.
  if (status === 'signed_in') return <Navigate to={safeNext(params.get('next'))} replace />
  return (
    <div className="login">
      <LoginBanners />
      <div className="login-brand">
        <h1 className="login-name">ALLU BABA</h1>
        <span className="login-tag">FANS • CONNECT • CELEBRATE</span>
        <Txt kind="small" className="centered">{t('login.welcome')}</Txt>
      </div>
      <LanguageChoice />
      <GoldCard className="login-card">
        <Txt kind="label" color="cream" as="h2">{t(creating ? 'login.createTitle' : 'login.title')}</Txt>
        {!challenge ? (
          <form className="login-form" onSubmit={(e) => { e.preventDefault(); if (isMobile(phone)) sendAgain() }}>
            <Txt kind="small" color="muted" as="label" htmlFor="login-phone">{t(creating ? 'auth.phone' : 'login.phone')}</Txt>
            <div className="login-phone">
              <Txt kind="label" color="cream">IN +91</Txt>
              <span className="login-prefix-line" />
              <input id="login-phone" ref={phoneInput} value={phone} onChange={(e) => setPhone(phoneDigits(e.target.value))} type="tel" autoComplete="tel" inputMode="numeric"
                placeholder={t('login.placeholder')} />
            </div>
            <Button type="submit" title={wait > 0 ? t('auth.resendIn', { n: wait }) : t(creating ? 'login.create' : 'login.continue')} busy={send.isPending}
              disabled={wait > 0 || !isMobile(phone)} />
            {phone.length === 10 && !isMobile(phone)
              ? <Txt kind="small" color="bad" className="centered" role="alert">{t('login.badPhone')}</Txt>
              : <Txt kind="small" color="muted" className="centered">{t(creating ? 'login.createNote' : 'login.otpNote')}</Txt>}
          </form>
        ) : (
          <form className="login-form" onSubmit={(e) => { e.preventDefault(); verify.mutate() }}>
            <Txt kind="small" color="muted">{t('auth.sent', { phone })}</Txt>
            <CodeField value={code} onChange={setCode} autoFocus />
            <Button type="submit" title={t(creating ? 'login.verifyCreate' : 'auth.signIn')} busy={verify.isPending} disabled={code.length !== 6} />
            <Row className="wrap">
              <Button kind="secondary" title={wait > 0 ? t('auth.resendIn', { n: wait }) : t('auth.resend')} disabled={wait > 0} busy={send.isPending} onClick={sendAgain} />
              <Button kind="secondary" title={t('auth.change')} onClick={() => { setChallenge(null); verify.reset() }} />
            </Row>
          </form>
        )}
        {error && <Notice bad>{errorText(error)}</Notice>}
        <span className="login-line" />
        <Row className="login-secure"><Icon name="shield-check" size={16} color="accent" /><Txt kind="small">{t('login.secure')}</Txt></Row>
      </GoldCard>
      <Txt kind="small" className="centered">
        {t(creating ? 'login.have' : 'login.new')}{' '}
        <Press className="inline-link" onClick={() => { setCreating(!creating); setChallenge(null); send.reset(); verify.reset(); setTimeout(() => phoneInput.current?.focus(), 0) }}>
          <Txt kind="small" color="accent" as="span" className="bold">{t(creating ? 'login.signInInstead' : 'login.create')}</Txt>
        </Press>
      </Txt>
      <Txt kind="small" color="muted" className="centered">
        <Press to="/legal/terms" className="inline-link"><Txt kind="small" color="muted" as="span">{t('legal.terms')}</Txt></Press>
        {'  ·  '}
        <Press to="/legal/privacy" className="inline-link"><Txt kind="small" color="muted" as="span">{t('legal.privacy')}</Txt></Press>
      </Txt>
    </div>
  )
}
