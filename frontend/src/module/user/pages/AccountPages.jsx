import { Alert } from '@app/lib/alert'
import { useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { openCheckout } from '../api/checkout'
import { api, uniqueKey } from '../api/client'
import PagedList from '../components/PagedList'
import { CodeField, LanguageChoice } from '../components/shared'
import { CountUp } from '../components/motion'
import { Button, Choices, Empty, Field, Icon, MenuItem, Notice, Page, Press, Row, Section, Status, Toggle, Txt } from '../components/ui'
import { useApp } from '../context/appContext'
import { useAction, useCountdown, useFormat, useGet, useGoBack, usePaged } from '../hooks'
import { notificationTarget, shareText } from '../utils'

// ── Payments and membership ──

/** Only the server decides whether a payment worked, never the checkout page. */
export function PaymentPage() {
  const { t, loadUser, user } = useApp()
  const { money } = useFormat()
  const goBack = useGoBack()
  const queryClient = useQueryClient()
  const { id } = useParams()
  // Razorpay Checkout opens on this page by itself. Test payments without Razorpay open a separate page from the button,
  // because browsers block pages that open by themselves.
  const result = useGet(`/payments/${id}`, {
    staleTime: 0,
    refetchInterval: (q) => (!q.state.data || ['created', 'pending'].includes(q.state.data.status) ? 4000 : false),
  })
  const payment = result.data
  const status = payment?.status

  useEffect(() => {
    if (!status || ['created', 'pending'].includes(status)) return
    for (const path of ['/subscriptions', '/fan-of-the-day', '/payments', '/profiles']) {
      queryClient.invalidateQueries({ predicate: (q) => q.queryKey[1] !== `/payments/${id}` && String(q.queryKey[1]).startsWith(path) })
    }
    loadUser().catch(() => {})
  }, [status, id, queryClient, loadUser])

  const { refetch } = result
  const pay = useCallback(() => {
    if (payment?.checkout) openCheckout(payment.checkout, user).then(() => refetch(), () => refetch())
  }, [payment, user, refetch])
  const opened = useRef(false)
  useEffect(() => {
    if (opened.current || status !== 'pending' || !payment?.checkout) return
    opened.current = true
    pay()
  }, [status, payment, pay])

  const waiting = ['created', 'pending'].includes(status)
  return (
    <Page result={result} className="payment-page">
      {payment && (
        <>
          {/* A ring turns while the payment is confirmed, then becomes a tick or a cross. Matches PaymentProgress in the app. */}
          <div className={`payment-progress ${waiting ? 'payment-waiting' : ['paid', 'refunded'].includes(status) ? 'payment-done' : 'payment-failed'}`}
            role="progressbar" aria-busy={waiting} aria-label={t(`status.${status}`)}>
            {waiting ? <Icon name="wallet" size={38} color="accent" />
              : <Icon name={['paid', 'refunded'].includes(status) ? 'check' : 'x'} size={56} color="onAccent" />}
          </div>
          <div className="payment-text">
            <Txt kind="title" as="h1">{money(payment.amount)}</Txt>
            <div aria-live="polite"><Status value={status} /></div>
          </div>
          {payment.under_review ? <Notice>{t('payments.review')}</Notice>
            : <Txt className="centered">{t(waiting ? 'payments.waiting' : status === 'paid' ? 'payments.done' : 'payments.notDone')}</Txt>}
          {waiting && payment.checkout && <Button kind="gold" icon="wallet" title={t('payments.pay')} onClick={pay} />}
          {waiting && !payment.checkout && payment.checkout_url && <Button kind="gold" icon="external-link" title={t('payments.open')} href={payment.checkout_url} />}
          {waiting && <Button kind="secondary" icon="refresh-cw" title={t('payments.check')} busy={result.isRefetching} onClick={() => result.refetch()} />}
          <Button kind="secondary" title={t('common.close')} onClick={goBack} />
        </>
      )}
    </Page>
  )
}

export function MembershipPage() {
  const { t, pick, language } = useApp()
  const { money, date } = useFormat()
  const navigate = useNavigate()
  const plans = useGet('/subscriptions/plans')
  const mine = useGet('/subscriptions/me', { staleTime: 0 })
  // One key for each plan, so retrying after a network problem can't create a second order.
  const keys = useRef({})
  // A promo code from the admin panel, checked against each plan: { code, results: { planId: { price, validity_days } } }.
  const [code, setCode] = useState('')
  const [promo, setPromo] = useState(null)
  const applyPromo = useAction(async () => {
    const results = {}
    let firstError = null
    for (const plan of plans.data?.items ?? []) {
      try {
        results[plan.id] = await api.post('/subscriptions/promo', { plan_id: plan.id, code: code.trim() })
      } catch (error) {
        firstError ??= error
      }
    }
    if (!Object.keys(results).length) throw firstError
    return { code: code.trim(), results }
  }, { onSuccess: setPromo })
  const buy = useAction((planId) => {
    keys.current[planId] ??= uniqueKey()
    const promoCode = promo?.results[planId] ? promo.code : undefined
    return api.post('/subscriptions', { plan_id: planId, idempotency_key: keys.current[planId], ...(promoCode && { promo_code: promoCode }) })
  }, {
    refresh: ['/payments'],
    onSuccess: (result, planId) => {
      delete keys.current[planId]
      navigate(`/payments/${result.payment_id}`, { replace: true })
    },
  })
  const tryBuying = (planId) => buy.mutate(planId, { onError: (error) => { if (error.status >= 400) delete keys.current[planId] } })
  const current = mine.data?.current
  const history = mine.data?.history ?? []
  return (
    <Page result={plans}>
      {current && <Notice>{t('membership.current', { plan: pick(current, 'name'), date: date(current.expires_at) })}</Notice>}
      {plans.data && !plans.data.enabled && <Notice>{t('membership.closed')}</Notice>}
      <div className="plans">
        {plans.data?.fotd_discount_percent > 0 && <Notice>{t('membership.fotdDiscount', { n: plans.data.fotd_discount_percent })}</Notice>}
        {plans.data?.enabled && (
          <form className="panel promo" onSubmit={(e) => { e.preventDefault(); if (code.trim().length >= 3) applyPromo.mutate() }}>
            <Row className="promo-row">
              <span className="flex"><Field label={t('promo.label')} value={code} onChange={(value) => { setCode(value.toUpperCase()); setPromo(null) }} maxLength={30} autoCapitalize="characters" spellCheck={false} /></span>
              <Button type="submit" kind="secondary" title={t('promo.apply')} busy={applyPromo.isPending} disabled={code.trim().length < 3} />
            </Row>
            {promo && <Notice>{t('promo.applied', { code: promo.code })}{Object.values(promo.results)[0]?.description ? ` · ${Object.values(promo.results)[0].description}` : ''}</Notice>}
          </form>
        )}
      {plans.data?.items.map((plan) => {
          const offer = promo?.results[plan.id]
          const price = offer ? offer.price : plan.your_price ?? plan.price
          const benefits = language === 'te' && plan.benefits_te.length ? plan.benefits_te : plan.benefits
          return (
            <div key={plan.id} className="panel">
              <Txt kind="heading" as="h2">{pick(plan, 'name')}</Txt>
              <Txt>
                {price < plan.price && <s className="muted">{money(plan.price)}</s>}{price < plan.price ? ' ' : ''}
                {t('membership.price', { price: money(price), days: offer ? offer.validity_days : plan.validity_days })}
              </Txt>
              {benefits.map((benefit) => <Row key={benefit} className="top"><Icon name="check" size={20} color="good" /><Txt className="flex">{benefit}</Txt></Row>)}
              {plan.terms ? <Txt kind="small" color="muted">{plan.terms}</Txt> : null}
              {plans.data.enabled && (!current || current.key === plan.key) && (
                <Button kind="gold" title={t(current ? 'membership.renew' : 'membership.buy')} busy={buy.isPending && buy.variables === plan.id}
                  disabled={buy.isPending} onClick={() => tryBuying(plan.id)} />
              )}
            </div>
          )
        })}
      </div>
      <Txt color="muted">{t('membership.noAutoRenew')}</Txt>
      {history.length > 0 && (
        <Section title={t('membership.history')}>
          {history.map((item) => (
            <div key={item.id}><Txt>{pick(item, 'name')} · {date(item.starts_at)} – {date(item.expires_at)}</Txt><Status value={item.status} /></div>
          ))}
        </Section>
      )}
      <Button kind="secondary" title={t('payments.title')} to="/payments" />
    </Page>
  )
}

export function PaymentsPage() {
  const { t } = useApp()
  const { money, date } = useFormat()
  return (
    <PagedList result={usePaged('/payments')} empty={t('payments.empty')} renderItem={(item) => (
      <div className="panel">
        <Row><Txt kind="label" className="flex">{t(`payments.${item.purpose}`)}</Txt><Txt kind="label">{money(item.amount)}</Txt></Row>
        <Txt color="muted">{item.purpose === 'fan_of_day' ? date(item.item) : item.item} · {date(item.created_at)}</Txt>
        <Status value={item.status} />
        {item.under_review && <Txt color="wait">{t('payments.review')}</Txt>}
        {item.refund_status && <Txt kind="small">{t('payments.refund', { status: t(`status.${item.refund_status}`) })}</Txt>}
        {item.reference && <Txt kind="small" color="muted">{item.reference}</Txt>}
        {item.can_pay && <Button kind="gold" icon="wallet" title={t('payments.pay')} to={`/payments/${item.id}`} />}
      </div>
    )} />
  )
}

// ── Points and referrals ──
export function PointsPage() {
  const { t, pick, settings } = useApp()
  const { date } = useFormat()
  const points = useGet('/points', { staleTime: 0 })
  const referrals = useGet('/referrals')
  const keys = useRef({})
  const redeem = useAction((id) => {
    keys.current[id] ??= uniqueKey()
    return api.post('/points/redemptions', { reward_id: id, idempotency_key: keys.current[id] })
  }, {
    refresh: ['/points'],
    onSuccess: (_, id) => {
      delete keys.current[id]
      Alert.alert(t('points.requested'), t('points.requestedHint'))
    },
  })
  const confirm = (reward) => Alert.alert(pick(reward, 'name'), t('points.confirm', { n: reward.cost }), [
    { text: t('common.cancel'), style: 'cancel' }, { text: t('points.redeem'), onPress: () => redeem.mutate(reward.id) },
  ])
  const data = points.data
  const code = referrals.data?.code
  const share = () => shareText(t('referral.message', { code }))
    .then((copied) => copied && Alert.alert(t('web.copied')))
    .catch(() => Alert.alert(t('error.generic')))
  return (
    <Page result={points}>
      {data && (
        <>
          <div><Txt color="muted">{t('points.balance')}</Txt><Txt kind="title"><CountUp value={data.balance} /></Txt></div>
          <Button kind="secondary" title={t('points.history')} to="/points/history" />
          <Section title={t('points.earn')}>
            {data.rules.length === 0 && <Txt color="muted">{t('points.noRules')}</Txt>}
            {data.rules.map((rule) => (
              <div key={rule.key}>
                <Txt>{pick(rule, 'description')} · +{rule.points}</Txt>
                <Txt kind="small" color="muted">{t('points.limit', { n: rule.daily_limit })}{rule.expiry_days ? ` ${t('points.expiry', { n: rule.expiry_days })}` : ''}</Txt>
              </div>
            ))}
          </Section>
          {data.rewards.length > 0 && (
            <Section title={t('points.rewards')}>
              {data.rewards.map((reward) => (
                <div key={reward.id} className="panel">
                  <Txt kind="label">{pick(reward, 'name')}</Txt>
                  {reward.description ? <Txt color="muted">{reward.description}</Txt> : null}
                  <Button kind="secondary" title={t('points.redeemFor', { n: reward.cost })} disabled={redeem.isPending || data.balance < reward.cost} onClick={() => confirm(reward)} />
                </div>
              ))}
            </Section>
          )}
        </>
      )}
      {code && (
        <Section title={t('referral.title')}>
          <Txt>{t(`referral.how.${settings.referral_qualifying_event ?? 'onboarding'}`)}</Txt>
          <Txt kind="title" className="referral-code">{code}</Txt>
          <Button icon="share-2" title={t('referral.share')} onClick={share} />
          <Txt color="muted">{t('referral.totals', referrals.data.totals)}</Txt>
          {referrals.data.items.map((item) => (
            <Row key={item.id}><Txt className="flex">{item.name} · {date(item.created_at)}</Txt><Status value={item.status} /></Row>
          ))}
        </Section>
      )}
    </Page>
  )
}

export function PointsHistoryPage() {
  const { t } = useApp()
  const { date } = useFormat()
  return (
    <PagedList result={usePaged('/points/history')} empty={t('points.noHistory')} renderItem={(item) => (
      <div className="panel">
        <Row className="top">
          <Txt className="flex">{item.reason}</Txt>
          <Txt kind="label" color={item.delta > 0 ? 'good' : 'ink'}>{item.delta > 0 ? `+${item.delta}` : item.delta}</Txt>
        </Row>
        <Txt kind="small" color="muted">
          {t(`points.${item.entry_type}`)} · {date(item.created_at)}{item.expires_at ? ` · ${t('points.expires', { date: date(item.expires_at) })}` : ''}
        </Txt>
      </div>
    )} />
  )
}

// ── Notifications ──
export function NotificationsPage() {
  const { t, ready } = useApp()
  const { ago } = useFormat()
  const navigate = useNavigate()
  const result = usePaged('/notifications', {}, { enabled: ready })
  const unread = result.data?.pages[0]?.unread ?? 0
  const read = useAction((id) => api.post('/notifications/read', id ? { id } : {}), { refresh: ['/notifications'], quiet: true })
  if (!ready) return <Empty text={t('notifications.guest')}><Button title={t('auth.signIn')} to="/login?next=/alerts" /></Empty>
  const open = (item) => {
    if (!item.read_at) read.mutate(item.id)
    const target = notificationTarget(item.data)
    if (target) navigate(target)
  }
  return (
    <PagedList result={result} gap={false} empty={t('notifications.empty')}
      header={unread > 0 && <div className="padded"><Button kind="secondary" title={t('notifications.readAll')} busy={read.isPending} onClick={() => read.mutate(null)} /></div>}
      renderItem={(item) => (
        <Press className={`notification${item.read_at ? '' : ' notification-unread'}`} label={`${item.read_at ? '' : `${t('notifications.unread')}. `}${item.title}. ${item.body}`} onClick={() => open(item)}>
          <Txt kind="label">{item.title}</Txt>
          <Txt>{item.body}</Txt>
          <Txt kind="small" color="muted">{ago(item.created_at)}</Txt>
        </Press>
      )} />
  )
}

export function NotificationSettingsPage() {
  const { t } = useApp()
  const result = useGet('/notifications/preferences')
  const save = useAction(({ category, ...body }) => api.put(`/notifications/preferences/${category}`, body), { refresh: ['/notifications/preferences'] })
  return (
    <Page result={result}>
      {result.data?.items.map((p) => {
        const change = (values) => save.mutate({ category: p.category, in_app: p.in_app, push: p.push, ...values })
        const off = p.essential || save.isPending
        return (
          <Section key={p.category} title={t(`notify.${p.category}`)}>
            {p.essential && <Txt color="muted">{t('notify.essential')}</Txt>}
            <Toggle label={t('notify.inApp')} value={p.in_app} disabled={off} onChange={(value) => change({ in_app: value })} />
            <Toggle label={t('notify.push')} value={p.push} disabled={off} onChange={(value) => change({ push: value })} />
          </Section>
        )
      })}
    </Page>
  )
}

// ── Settings, privacy and support ──
export function SettingsPage() {
  const { t, status, ready, settings, signOut } = useApp()
  const navigate = useNavigate()
  const leave = useAction((everywhere) => signOut(everywhere), { onSuccess: () => navigate('/', { replace: true }) })
  const confirm = (everywhere) => Alert.alert(t(everywhere ? 'settings.signOutAll' : 'settings.signOut'), undefined, [
    { text: t('common.cancel'), style: 'cancel' }, { text: t('settings.signOut'), style: 'destructive', onPress: () => leave.mutate(everywhere) },
  ])
  const item = (icon, title, to) => <MenuItem icon={icon} title={t(title)} to={to} />
  return (
    <Page className="page-flush">
      {!ready && <div className="padded"><LanguageChoice label={t('profile.language')} /></div>}
      <div>
        {ready && item('user', 'profile.edit', '/me/edit')}
        {ready && item('bell', 'notify.title', '/settings/notifications')}
        {ready && item('lock', 'people.blocked', '/me/blocked')}
        {ready && item('shield', 'settings.devices', '/settings/devices')}
        {ready && item('flag', 'decisions.title', '/settings/decisions')}
        {item('newspaper', 'legal.terms', '/legal/terms')}
        {item('lock', 'legal.privacy', '/legal/privacy')}
        {item('megaphone', 'grievance.title', '/help')}
      </div>
      {settings.support_contact ? <Txt className="padded">{t('settings.contact', { contact: settings.support_contact })}</Txt> : null}
      {status === 'signed_in' && (
        <div>
          <MenuItem icon="log-out" title={t('settings.signOut')} onClick={() => confirm(false)} />
          <MenuItem icon="log-out" title={t('settings.signOutAll')} onClick={() => confirm(true)} />
          <MenuItem danger icon="trash-2" title={t('delete.title')} to="/settings/delete" />
        </div>
      )}
    </Page>
  )
}

export function SessionsPage() {
  const { t } = useApp()
  const { ago } = useFormat()
  const result = useGet('/auth/sessions')
  const remove = useAction((id) => api.del(`/auth/sessions/${id}`), { refresh: ['/auth/sessions'] })
  return (
    <Page result={result}>
      {result.data?.items.map((session) => (
        <div key={session.id} className="panel">
          <Txt kind="label">{session.device_name ?? t(`settings.${session.client}`)}</Txt>
          <Txt color="muted">{session.current ? t('settings.thisDevice') : ago(session.last_used_at)}</Txt>
          {!session.current && <Button kind="secondary" title={t('settings.signOut')} disabled={remove.isPending} onClick={() => remove.mutate(session.id)} />}
        </div>
      ))}
    </Page>
  )
}

export function DecisionsPage() {
  const { t } = useApp()
  const { date } = useFormat()
  const result = usePaged('/reports/decisions')
  const canAppeal = result.data?.pages[0]?.appeals_enabled
  return (
    <PagedList result={result} empty={t('decisions.empty')} renderItem={(item) => (
      <div className="panel">
        <Txt kind="heading">{t(`decisions.${item.action}`)}</Txt>
        <Txt>{item.reason}</Txt>
        <Txt kind="small" color="muted">{date(item.created_at)}</Txt>
        {item.appeal_status ? (
          <div>
            <Status value={item.appeal_status === 'open' ? 'pending' : item.appeal_status} />
            {item.decision_reason ? <Txt>{item.decision_reason}</Txt> : null}
          </div>
        ) : canAppeal && <Button kind="secondary" title={t('decisions.appeal')} to={`/settings/decisions/${item.id}/appeal`} />}
      </div>
    )} />
  )
}

export function AppealPage() {
  const { t } = useApp()
  const goBack = useGoBack()
  const { id } = useParams()
  const [message, setMessage] = useState('')
  const send = useAction(() => api.post(`/reports/decisions/${id}/appeal`, { message: message.trim() }), { refresh: ['/reports/decisions'], onSuccess: goBack })
  return (
    <Page>
      <Field label={t('decisions.why')} value={message} onChange={setMessage} multiline maxLength={1000} hint={t('decisions.once')} autoFocus />
      <Button title={t('common.send')} busy={send.isPending} disabled={message.trim().length < 10} onClick={() => send.mutate()} />
    </Page>
  )
}

export function LegalPage() {
  const { language } = useApp()
  const { slug } = useParams()
  const result = useGet(`/app/legal/${slug}?language=${language}`)
  return (
    <Page result={result}>
      {result.data && <><Txt kind="title" as="h1">{result.data.title}</Txt><Txt>{result.data.body}</Txt></>}
    </Page>
  )
}

const HELP_TYPES = ['grievance', 'takedown', 'impersonation', 'correction']

export function HelpPage() {
  const { t, user } = useApp()
  const goBack = useGoBack()
  const [params] = useSearchParams()
  const [form, setForm] = useState({
    type: HELP_TYPES.includes(params.get('type')) ? params.get('type') : 'grievance',
    name: user?.display_name ?? '', contact: '', content_url: params.get('url') ?? '', description: '',
  })
  const set = (key) => (value) => setForm((current) => ({ ...current, [key]: value }))
  const send = useAction(() => api.post('/grievances', form), {
    onSuccess: () => {
      goBack()
      Alert.alert(t('grievance.sent'))
    },
  })
  const complete = form.name.trim().length >= 2 && form.contact.trim().length >= 5 && form.description.trim().length >= 20
  return (
    <Page>
      <Choices label={t('grievance.type')} options={HELP_TYPES.map((id) => ({ id, name: t(`grievance.${id}`) }))} value={form.type} onChange={set('type')} />
      <Field label={t('profile.name')} value={form.name} onChange={set('name')} maxLength={100} />
      <Field label={t('grievance.contact')} value={form.contact} onChange={set('contact')} maxLength={150} autoCapitalize="none" />
      <Field label={t('grievance.link')} value={form.content_url} onChange={set('content_url')} maxLength={500} autoCapitalize="none" hint={t('common.optional')} />
      <Field label={t('grievance.details')} value={form.description} onChange={set('description')} multiline maxLength={3000} hint={t('grievance.detailsHint')} />
      <Button title={t('common.send')} busy={send.isPending} disabled={!complete} onClick={() => send.mutate()} />
    </Page>
  )
}

export function DeleteAccountPage() {
  const { t, user, loadUser } = useApp()
  const { date } = useFormat()
  const [challenge, setChallenge] = useState(null)
  const [code, setCode] = useState('')
  const [reason, setReason] = useState('')
  const [wait, setWait] = useCountdown()
  const send = useAction(() => api.post('/users/me/deletion/otp'), {
    onSuccess: (result) => {
      setChallenge(result)
      setCode('')
      setWait(result.resendIn)
    },
  })
  const request = useAction(() => api.post('/users/me/deletion', { challengeId: challenge.challengeId, code, reason: reason.trim() }), { onSuccess: loadUser })
  const cancel = useAction(() => api.del('/users/me/deletion'), {
    onSuccess: () => {
      setChallenge(null)
      return loadUser()
    },
  })
  if (user.deletion_requested_at) {
    return (
      <Page>
        <Notice>{t('delete.pending', { date: date(user.deletion_requested_at) })}</Notice>
        <Button kind="secondary" title={t('delete.cancel')} busy={cancel.isPending} onClick={() => cancel.mutate()} />
      </Page>
    )
  }
  return (
    <Page>
      <Txt>{t('delete.explain')}</Txt>
      <Txt>{t('delete.kept')}</Txt>
      <Field label={t('delete.reason')} value={reason} onChange={setReason} multiline maxLength={500} hint={t('common.optional')} />
      <Button kind="secondary" title={wait > 0 ? t('auth.resendIn', { n: wait }) : t('delete.sendCode')} busy={send.isPending} disabled={wait > 0} onClick={() => send.mutate()} />
      {challenge && (
        <>
          <CodeField value={code} onChange={setCode} />
          <Button kind="danger" title={t('delete.confirm')} busy={request.isPending} disabled={code.length !== 6} onClick={() => request.mutate()} />
        </>
      )}
    </Page>
  )
}
