import { Alert } from '@app/lib/alert'
import { useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { api, uniqueKey } from '../api/client'
import PagedList from '../components/PagedList'
import { FanOfTheDayBanner } from '../components/shared'
import { Button, Empty, Field, Notice, Page, Section, Status, Ticket, Toggle, Txt } from '../components/ui'
import { useApp } from '../context/appContext'
import { useAction, useFormat, useGet, useMemberOnly, usePaged } from '../hooks'

function Slot({ slot }) {
  const { t } = useApp()
  const { date, money } = useFormat()
  const memberOnly = useMemberOnly()
  const navigate = useNavigate()
  const price = !slot.available ? t('fotd.taken') : slot.your_price === 0 ? t('fotd.free') : money(slot.your_price)
  return (
    <Ticket tone="surface" label={`${date(slot.slot_date)}, ${price}`} className={slot.available ? undefined : 'slot-off'}
      stub={<Txt kind="label" color={slot.available ? 'accent' : 'muted'} className="price">{price}</Txt>}
      onClick={slot.available ? () => memberOnly(() => navigate(`/fan-of-the-day/${slot.id}`)) : undefined}>
      <Txt kind="heading">{date(slot.slot_date)}</Txt>
      <Txt kind="small" color="muted">{slot.label}</Txt>
    </Ticket>
  )
}

export function FanOfTheDayPage() {
  const { t, language, ready } = useApp()
  const result = useGet('/fan-of-the-day/slots', { staleTime: 0 })
  const data = result.data
  return (
    <Page result={result}>
      <FanOfTheDayBanner />
      {data && (
        <>
          <Section title={t('fotd.rules')}>
            <Txt>{data.rules[language] ?? data.rules.en}</Txt>
            <Txt color="muted">{t('fotd.cutoff', { n: data.cancel_cutoff_hours })}</Txt>
          </Section>
          {ready && <Button kind="secondary" title={t('fotd.mine')} to="/fan-of-the-day/bookings" />}
          {!data.enabled ? <Notice>{t('fotd.closed')}</Notice> : (
            <Section title={t('fotd.choose')}>
              {data.discount_percent > 0 && <Notice>{t('fotd.discount', { n: data.discount_percent })}</Notice>}
              {data.items.length === 0 && <Txt color="muted">{t('fotd.none')}</Txt>}
              <div className="slots">{data.items.map((slot) => <Slot key={slot.id} slot={slot} />)}</div>
            </Section>
          )}
        </>
      )}
    </Page>
  )
}

function BookSlot({ slot }) {
  const { t } = useApp()
  const { date, money } = useFormat()
  const navigate = useNavigate()
  const [message, setMessage] = useState('')
  const [accepted, setAccepted] = useState(false)
  // The same key is sent on every try, so pressing again after a network problem can't book twice.
  const key = useRef(null)
  const book = useAction(() => {
    key.current ??= uniqueKey()
    return api.post('/fan-of-the-day/bookings', { slot_id: slot.id, message: message.trim(), accept_rules: accepted, idempotency_key: key.current })
  }, {
    refresh: ['/fan-of-the-day', '/payments'],
    onSuccess: (result) => navigate(result.checkout || result.checkout_url ? `/payments/${result.payment_id}` : '/fan-of-the-day/bookings', { replace: true }),
  })
  // If the server answered, this attempt is over and the next one needs a new key.
  const tryBooking = () => book.mutate(undefined, { onError: (error) => { if (error.status >= 400) key.current = null } })
  return (
    <>
      <Txt kind="title" as="h1">{date(slot.slot_date)}</Txt>
      <Txt color="muted">{slot.label}</Txt>
      <Txt kind="heading">{slot.your_price === 0 ? t('fotd.free') : money(slot.your_price)}</Txt>
      <Field label={t('fotd.message')} value={message} onChange={setMessage} multiline maxLength={200} hint={t('common.optional')} />
      <Toggle label={t('fotd.accept')} value={accepted} onChange={setAccepted} />
      {slot.your_price > 0 && <Txt color="muted">{t('fotd.hold')}</Txt>}
      <Button kind="gold" title={t(slot.your_price === 0 ? 'fotd.book' : 'fotd.pay')} busy={book.isPending} disabled={!accepted} onClick={tryBooking} />
    </>
  )
}

export function BookSlotPage() {
  const { t } = useApp()
  const { id } = useParams()
  const result = useGet('/fan-of-the-day/slots')
  const slot = result.data?.items.find((s) => s.id === id)
  return <Page result={result}>{slot ? <BookSlot slot={slot} /> : <Empty text={t('error.NOT_FOUND')} />}</Page>
}

export function BookingsPage() {
  const { t } = useApp()
  const { date } = useFormat()
  const cancel = useAction((id) => api.post(`/fan-of-the-day/bookings/${id}/cancel`), { refresh: ['/fan-of-the-day', '/payments'] })
  const confirm = (id) => Alert.alert(t('fotd.cancel'), t('fotd.cancelHint'), [
    { text: t('common.close'), style: 'cancel' }, { text: t('fotd.cancel'), style: 'destructive', onPress: () => cancel.mutate(id) },
  ])
  return (
    <PagedList result={usePaged('/fan-of-the-day/bookings')} empty={t('fotd.noBookings')} renderItem={(item) => (
      <div className="booking">
        <Txt kind="heading">{date(item.slot_date)}</Txt>
        <Txt color="muted">{item.label}</Txt>
        <Status value={item.status} />
        {item.status_reason ? <Txt kind="small">{item.status_reason}</Txt> : null}
        {item.refund_status && <Txt kind="small" color="muted">{t('payments.refund', { status: t(`status.${item.refund_status}`) })}</Txt>}
        {item.can_pay && <Button kind="gold" title={t('fotd.pay')} to={`/payments/${item.payment_id}`} />}
        {['held', 'confirmed'].includes(item.status) && <Button kind="secondary" title={t('fotd.cancel')} disabled={cancel.isPending} onClick={() => confirm(item.id)} />}
      </div>
    )} />
  )
}
