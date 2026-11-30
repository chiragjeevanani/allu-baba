import { label } from '../utils/format'

const TONES = {
  good: ['active', 'approved', 'published', 'paid', 'confirmed', 'processed', 'resolved', 'rewarded', 'fulfilled', 'released', 'available', 'in_cinemas', 'overturned'],
  wait: ['pending', 'open', 'in_review', 'pending_review', 'correction_requested', 'held', 'requested', 'processing', 'review', 'created', 'in_progress', 'unconfirmed', 'upcoming', 'delayed', 'restricted', 'region_restricted', 'postponed'],
  bad: ['suspended', 'rejected', 'failed', 'removed', 'disputed', 'banned', 'unavailable'],
}

// The word always carries the meaning. Colour only makes it quicker to spot.
export default function Status({ value }) {
  if (!value) return '–'
  const tone = Object.keys(TONES).find((t) => TONES[t].includes(value)) ?? 'plain'
  return <span className={`status status-${tone}`}>{label(value)}</span>
}
