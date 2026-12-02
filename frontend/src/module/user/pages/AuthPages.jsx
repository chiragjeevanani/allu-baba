import { useState } from 'react'
import { Navigate, useSearchParams } from 'react-router-dom'
import { api, verifyOtp } from '../api/client'
import { CodeField, LanguageChoice } from '../components/shared'
import { Button, Field, Notice, Page, Row, Txt } from '../components/ui'
import { useApp } from '../context/appContext'
import { useAction, useCountdown, useErrorText } from '../hooks'
import { safeNext } from '../utils'

export function LoginPage() {
  const { t, signedIn, status } = useApp()
  const [params] = useSearchParams()
  const errorText = useErrorText()
  const [phone, setPhone] = useState('')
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
    <Page>
      <LanguageChoice />
      <Txt kind="title" as="h1">{t('auth.title')}</Txt>
      {!challenge ? (
        <form className="form" onSubmit={(e) => { e.preventDefault(); sendAgain() }}>
          <Txt color="muted">{t('auth.intro')}</Txt>
          <Field label={t('auth.phone')} value={phone} onChange={setPhone} type="tel" autoComplete="tel" placeholder="98765 43210" maxLength={20} />
          <Button type="submit" title={wait > 0 ? t('auth.resendIn', { n: wait }) : t('auth.send')} busy={send.isPending}
            disabled={wait > 0 || phone.replace(/\D/g, '').length < 10} />
        </form>
      ) : (
        <form className="form" onSubmit={(e) => { e.preventDefault(); verify.mutate() }}>
          <Txt color="muted">{t('auth.sent', { phone })}</Txt>
          <CodeField value={code} onChange={setCode} autoFocus />
          <Button type="submit" title={t('auth.signIn')} busy={verify.isPending} disabled={code.length !== 6} />
          <Row className="wrap">
            <Button kind="secondary" title={wait > 0 ? t('auth.resendIn', { n: wait }) : t('auth.resend')} disabled={wait > 0} busy={send.isPending} onClick={sendAgain} />
            <Button kind="secondary" title={t('auth.change')} onClick={() => { setChallenge(null); verify.reset() }} />
          </Row>
        </form>
      )}
      {error && <Notice bad>{errorText(error)}</Notice>}
    </Page>
  )
}


