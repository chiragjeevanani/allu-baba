const rupees = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2, minimumFractionDigits: 0 })
const day = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
const dayTime = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' })

const none = (value) => value === null || value === undefined || value === ''
export const money = (paise) => (none(paise) ? '–' : rupees.format(paise / 100))
/** Dates without a time (YYYY-MM-DD) are read as local days, so they never shift by one. */
export const date = (value) => (none(value) ? '–' : day.format(new Date(/^\d{4}-\d\d-\d\d$/.test(value) ? `${value}T00:00` : value)))
export const dateTime = (value) => (none(value) ? '–' : dayTime.format(new Date(value)))
export const number = (value) => (none(value) ? '–' : new Intl.NumberFormat('en-IN').format(value))
export const label = (key) => {
  if (none(key)) return '–'
  const words = String(key).replaceAll('_', ' ')
  return words.charAt(0).toUpperCase() + words.slice(1)
}

/** Converts an ISO time to the value a datetime-local input needs. */
export function toLocalInput(iso) {
  if (!iso) return ''
  const d = new Date(iso)
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
}
