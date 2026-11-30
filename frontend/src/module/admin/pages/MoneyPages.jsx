import { useSearchParams } from 'react-router-dom'
import { api } from '../api/client'
import ListPage from '../components/ListPage'
import { dateTime, label, money, number } from '../utils/format'

const reason = { name: 'reason', label: 'Reason', type: 'textarea', required: true, max: 500, hint: 'Saved in the audit log. Members may see it.' }

export function PaymentsPage() {
  return (
    <ListPage title="Payments" description="Only a verified message from the payment gateway can mark a payment as paid." path="/admin/payments"
      filters={[
        { name: 'status', label: 'Status', options: ['created', 'pending', 'paid', 'failed', 'cancelled', 'refunded', 'disputed'] },
        { name: 'exceptions', label: 'Show', options: ['true'], names: { true: 'Needs checking' } },
      ]}
      columns={[
        { key: 'member', label: 'Member' }, { key: 'purpose', label: 'For', type: 'label' }, { key: 'amount', label: 'Amount', type: 'money' }, { key: 'status', label: 'Status', type: 'status' },
        { key: 'exception', label: 'Needs checking', render: (p) => p.exception ? <span className="warn">{p.exception}</span> : 'No' }, { key: 'refund_status', label: 'Refund', type: 'status' }, { key: 'created_at', label: 'Started', type: 'datetime' },
      ]}
      details={(p) => [['Payment ID', p.id], ['Gateway', label(p.provider)], ['Gateway order', p.provider_order_id], ['Gateway payment', p.provider_payment_id], ['Paid', p.paid_at && dateTime(p.paid_at)], ['Resolution', p.resolution_note]]}
      actions={(p) => [
        p.provider_order_id && ['created', 'pending', 'failed', 'cancelled'].includes(p.status) && { label: 'Check', dialog: {
          title: 'Check this payment with the gateway?', intro: 'If the gateway confirms it, the purchase is activated with the same checks as usual.',
          success: (r) => `Result: ${label(r.result)}`, onSubmit: () => api.post(`/admin/payments/${p.id}/reconcile`),
        } },
        p.status === 'paid' && !p.refund_id && { label: 'Refund', danger: true, dialog: {
          title: `Request a ${money(p.amount)} refund?`, intro: 'The refund is only sent after it’s approved on the Refunds page.', fields: [reason], submitLabel: 'Request refund', success: 'Refund requested',
          onSubmit: (body) => api.post(`/admin/payments/${p.id}/refund`, body),
        } },
        p.exception && { label: 'Mark as checked', dialog: {
          title: 'Mark this payment as checked?', intro: 'This clears the warning only. It doesn’t change the payment or what was bought.', fields: [{ ...reason, label: 'What you found and did' }], success: 'Marked as checked',
          onSubmit: (body) => api.post(`/admin/payments/${p.id}/resolve`, body),
        } },
      ]} />
  )
}

export function RefundsPage() {
  const decide = (r, approve) => ({
    label: approve ? 'Approve' : 'Reject', danger: !approve,
    dialog: {
      title: approve ? `Send ${money(r.amount)} back to ${r.member}?` : `Reject the refund for ${r.member}?`,
      intro: approve ? 'This sends real money back through the payment gateway and can’t be undone. What they bought is cancelled.' : undefined,
      fields: [reason], submitLabel: approve ? 'Send refund' : 'Reject', success: (result) => `Refund: ${label(result.status).toLowerCase()}`,
      onSubmit: (body) => api.post(`/admin/refunds/${r.id}/decision`, { ...body, approve }),
    },
  })
  return (
    <ListPage title="Refunds" description="If a refund stays in Processing, check the gateway’s dashboard. It may already have been sent." path="/admin/refunds" emptyText="There are no refunds here."
      filters={[{ name: 'status', label: 'Status', options: ['requested', 'processing', 'processed', 'failed', 'rejected'] }]}
      columns={[
        { key: 'member', label: 'Member' }, { key: 'purpose', label: 'For', type: 'label' }, { key: 'amount', label: 'Amount', type: 'money' },
        { key: 'reason', label: 'Reason' }, { key: 'status', label: 'Status', type: 'status' }, { key: 'created_at', label: 'Requested', type: 'datetime' },
      ]}
      details={(r) => [['Payment ID', r.payment_id], ['Gateway refund', r.provider_refund_id], ['Updated', dateTime(r.updated_at)]]}
      actions={(r) => ['requested', 'failed'].includes(r.status) ? [decide(r, true), decide(r, false)] : []} />
  )
}

export function SubscriptionsPage() {
  return (
    <ListPage title="Subscriptions" path="/admin/subscriptions" filters={[{ name: 'status', label: 'Status', options: ['pending', 'active', 'expired', 'cancelled', 'refunded'] }]}
      columns={[
        { key: 'member', label: 'Member' }, { key: 'plan', label: 'Plan' }, { key: 'amount', label: 'Price', type: 'money' }, { key: 'payment_status', label: 'Payment', type: 'status' },
        { key: 'starts_at', label: 'Starts', type: 'date' }, { key: 'expires_at', label: 'Ends', type: 'date' }, { key: 'status', label: 'Status', type: 'status' },
      ]} />
  )
}

export function PaymentEventsPage() {
  return (
    <ListPage title="Gateway events" description="Each verified event is handled only once. “Unmatched” means no payment was found for it." path="/admin/payment-events"
      columns={[
        { key: 'created_at', label: 'Received', type: 'datetime' }, { key: 'provider', label: 'Gateway', type: 'label' }, { key: 'type', label: 'Event', type: 'label' },
        { key: 'result', label: 'Result', type: 'label' }, { key: 'provider_order_id', label: 'Gateway order' },
      ]} />
  )
}

export function BookingsPage() {
  return (
    <ListPage title="Fan of the Day bookings" description="Each slot can only have one booking." path="/admin/fotd-bookings"
      filters={[{ name: 'status', label: 'Status', options: ['held', 'confirmed', 'completed', 'lapsed', 'cancelled', 'refunded'] }]}
      columns={[
        { key: 'slot_date', label: 'Date', type: 'date' }, { key: 'label', label: 'Slot' }, { key: 'member', label: 'Member' }, { key: 'amount', label: 'Amount', type: 'money' },
        { key: 'payment_status', label: 'Payment', type: 'status' }, { key: 'refund_status', label: 'Refund', type: 'status' }, { key: 'status', label: 'Booking', type: 'status' },
      ]}
      details={(b) => [['Message', b.message], ['Reason', b.status_reason], ['Held until', b.status === 'held' && dateTime(b.hold_expires_at)], ['Booked', dateTime(b.created_at)]]}
      actions={(b) => [
        (b.status === 'confirmed' || (['held', 'lapsed'].includes(b.status) && b.payment_status === 'paid')) && { label: 'Reschedule', dialog: {
          title: `Move ${b.member}’s booking`, fields: [{ name: 'slot_id', label: 'Free slot', type: 'remote', source: '/admin/options/fotd-slots', required: true }, reason], success: 'Booking moved',
          onSubmit: (body) => api.post(`/admin/fotd-bookings/${b.id}/reschedule`, body),
        } },
        ['held', 'confirmed'].includes(b.status) && { label: 'Cancel booking', danger: true, dialog: {
          title: `Cancel ${b.member}’s booking?`, intro: 'The slot opens up for other members.', initial: { refund: b.payment_status === 'paid' },
          fields: [{ name: 'refund', label: 'Request a refund if it was paid for', type: 'checkbox' }, reason], success: 'Booking cancelled', onSubmit: (body) => api.post(`/admin/fotd-bookings/${b.id}/cancel`, body),
        } },
      ]} />
  )
}

export function PointsLedgerPage() {
  const [params] = useSearchParams()
  const userId = params.get('user_id') ?? ''
  return (
    <ListPage title="AB coins ledger" path="/admin/points-ledger" params={{ user_id: userId }}
      description={userId ? 'Showing one member. Entries can’t be edited. To fix one, reverse it.' : 'Entries can’t be edited. To fix one, reverse it. To adjust someone’s AB coins, open Members and choose “View AB coins history”.'}
      create={userId ? () => {
        // One key per dialog, so pressing the button again after a network problem cannot add AB coins twice.
        const key = crypto.randomUUID()
        return {
          title: 'Adjust AB coins', success: 'AB coins updated', submitLabel: 'Save',
          fields: [{ name: 'delta', label: 'AB coins to add', type: 'number', required: true, hint: 'Use a minus sign to take AB coins away.' }, reason],
          onSubmit: (body) => api.post('/admin/points-adjustments', { ...body, user_id: userId, idempotency_key: key }),
        }
      } : undefined}
      columns={[
        { key: 'created_at', label: 'When', type: 'datetime' }, { key: 'member', label: 'Member' }, { key: 'entry_type', label: 'Type', type: 'label' },
        { key: 'delta', label: 'AB coins', type: 'number' }, { key: 'reason', label: 'Reason' }, { key: 'actor', label: 'Changed by' }, { key: 'reversed', label: 'Reversed', type: 'bool' },
      ]}
      actions={(e) => e.reversed || e.reverses_id || e.entry_type === 'redeemed' ? [] : [{ label: 'Reverse', danger: true, dialog: {
        title: 'Reverse this entry?', intro: `This adds an entry for ${number(-e.delta)} AB coins. The member’s balance can go below zero.`, fields: [reason], success: 'Entry reversed',
        onSubmit: (body) => api.post(`/admin/points-ledger/${e.id}/reverse`, body),
      } }]} />
  )
}

export function ReferralsPage() {
  const decide = (r, approve) => ({
    label: approve ? 'Approve' : 'Reject', danger: !approve,
    dialog: {
      title: `${approve ? 'Approve' : 'Reject'} this referral?`, intro: approve ? 'AB coins are added once the friend has qualified.' : undefined, fields: [reason], success: 'Referral updated',
      onSubmit: (body) => api.post(`/admin/referrals/${r.id}/decision`, { ...body, approve }),
    },
  })
  return (
    <ListPage title="Referrals" description="Referrals with fraud warnings wait here. Families often share a network, so a warning doesn’t prove fraud." path="/admin/referrals"
      filters={[{ name: 'status', label: 'Status', options: ['review', 'pending', 'rewarded', 'rejected'] }]}
      columns={[
        { key: 'inviter', label: 'Invited by' }, { key: 'invitee', label: 'New member' }, { key: 'risk_flags', label: 'Warnings', type: 'list' },
        { key: 'qualified_at', label: 'Qualified', type: 'date' }, { key: 'status', label: 'Status', type: 'status' }, { key: 'created_at', label: 'Joined', type: 'date' },
      ]}
      details={(r) => [['Decision reason', r.decision_reason], ['Last updated', dateTime(r.updated_at)]]}
      actions={(r) => r.status === 'review' ? [decide(r, true), decide(r, false)] : []} />
  )
}

export function RedemptionsPage() {
  const decide = (r, approve) => ({
    label: approve ? 'Mark as sent' : 'Reject', danger: !approve,
    dialog: {
      title: approve ? `Mark ${r.reward} as sent?` : 'Reject this request?', intro: approve ? undefined : 'The AB coins go back to the member.', fields: [{ ...reason, label: 'Note' }], success: 'Request updated',
      onSubmit: (body) => api.post(`/admin/redemptions/${r.id}/decision`, { ...body, approve }),
    },
  })
  return (
    <ListPage title="Reward requests" path="/admin/redemptions" filters={[{ name: 'status', label: 'Status', options: ['requested', 'fulfilled', 'rejected'] }]}
      columns={[
        { key: 'member', label: 'Member' }, { key: 'reward', label: 'Reward' }, { key: 'cost', label: 'AB coins', type: 'number' },
        { key: 'status', label: 'Status', type: 'status' }, { key: 'note', label: 'Note' }, { key: 'created_at', label: 'Requested', type: 'datetime' },
      ]}
      actions={(r) => r.status === 'requested' ? [decide(r, true), decide(r, false)] : []} />
  )
}

export function PointsRulesPage() {
  return (
    <ListPage title="Earning rules" description="Changes only affect AB coins earned from now on. Daily limits stop anyone earning too many." path="/admin/points-rules" rowKey="key"
      columns={[
        { key: 'description', label: 'Action' }, { key: 'points', label: 'AB coins', type: 'number' }, { key: 'daily_limit', label: 'Daily limit', type: 'number' },
        { key: 'expiry_days', label: 'Expires after (days)', type: 'number' }, { key: 'is_active', label: 'On', type: 'bool' },
      ]}
      actions={(r) => [{ label: 'Edit', dialog: {
        title: r.description, initial: r, submitLabel: 'Save', success: 'Rule saved',
        fields: [
          { name: 'points', label: 'AB coins', type: 'number', min: 0, required: true }, { name: 'daily_limit', label: 'Times a day each member can earn this', type: 'number', min: 1, required: true },
          { name: 'expiry_days', label: 'Expires after (days)', type: 'number', min: 1, nullable: true, hint: 'Leave blank if AB coins never expire.' }, { name: 'is_active', label: 'Turn on this rule', type: 'checkbox' },
        ],
        onSubmit: (body) => api.patch(`/admin/points-rules/${r.key}`, body),
      } }]} />
  )
}
