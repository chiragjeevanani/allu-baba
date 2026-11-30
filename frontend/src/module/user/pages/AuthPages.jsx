import { useState } from 'react'
import { Navigate, useSearchParams } from 'react-router-dom'
import { api, verifyOtp } from '../api/client'
import { CodeField, LanguageChoice, SocialFields, StarPicker } from '../components/shared'
import { Button, Choices, Field, Notice, Page, Row, Section, Toggle, Txt } from '../components/ui'
import { useApp } from '../context/appContext'
import { useAction, useCountdown, useErrorText } from '../hooks'
import { GENDERS, safeNext } from '../utils'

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

export function OnboardingPage() {
  const { t, language, setUser, signOut } = useApp()
  const errorText = useErrorText()
  const [form, setForm] = useState({ display_name: '', gender: '', fan_of_celebrity_id: '', instagram_url: '', youtube_url: '', referral_code: '', terms: false })
  const set = (key) => (value) => setForm((current) => ({ ...current, [key]: value }))

  const save = useAction(() => {
    const { terms, referral_code: code, ...rest } = form
    return api.post('/users/me/onboarding', { ...rest, preferred_language: language, accept_terms: terms, ...(code.trim() && { referral_code: code.trim() }) })
  }, { quiet: true, onSuccess: setUser })
  const leave = useAction(() => signOut())

  return (
    <Page>
      <Txt kind="title" as="h1">{t('onboarding.title')}</Txt>
      <Txt color="muted">{t('onboarding.intro')}</Txt>
      <LanguageChoice label={t('profile.language')} />
      <Field label={t('profile.name')} value={form.display_name} onChange={set('display_name')} maxLength={60} autoComplete="name" />
      <Choices label={t('profile.gender')} options={GENDERS.map((id) => ({ id, name: t(`gender.${id}`) }))} value={form.gender} onChange={set('gender')} />
      <StarPicker value={form.fan_of_celebrity_id} onChange={set('fan_of_celebrity_id')} />
      <SocialFields form={form} set={set} />
      <Field label={t('onboarding.referral')} value={form.referral_code} onChange={(v) => set('referral_code')(v.toUpperCase())} maxLength={20} hint={t('common.optional')} />
      <Section>
        <Row className="wrap">
          <Button kind="secondary" title={t('legal.terms')} to="/legal/terms" target="_blank" />
          <Button kind="secondary" title={t('legal.privacy')} to="/legal/privacy" target="_blank" />
        </Row>
        <Toggle label={t('onboarding.accept')} value={form.terms} onChange={set('terms')} />
      </Section>
      {save.error && <Notice bad>{errorText(save.error)}</Notice>}
      <Button title={t('onboarding.finish')} busy={save.isPending} disabled={!form.terms || !form.gender || !form.fan_of_celebrity_id || form.display_name.trim().length < 2} onClick={() => save.mutate()} />
      <Button kind="secondary" title={t('settings.signOut')} busy={leave.isPending} onClick={() => leave.mutate()} />
    </Page>
  )
}
