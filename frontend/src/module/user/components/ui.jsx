import { posterColor } from '@app/theme'
import { useId, useRef } from 'react'
import { Link } from 'react-router-dom'
import { useApp } from '../context/appContext'
import { useErrorText } from '../hooks'
import { displayClass, safeHref } from '../utils'
import { ICONS } from './icons'

// Matches mobile/src/components/ui.js piece by piece, so change both together.
// Colours are names from the app's theme, such as "muted" or "accent".

const join = (...names) => names.filter(Boolean).join(' ')
const colour = (name) => (name ? `var(--${name})` : undefined)

const DISPLAY = ['display', 'title', 'heading']

export function Icon({ name, size = 22, color }) {
  const Shape = ICONS[name]
  return <Shape size={size} color={colour(color) ?? 'currentColor'} aria-hidden="true" className="icon" />
}

export function Txt({ kind = 'body', color, lines, as: Tag = 'span', className, style, children, ...props }) {
  const display = DISPLAY.includes(kind)
  return (
    <Tag {...props} className={join('txt', `txt-${kind}`, display && displayClass(children), lines && 'txt-lines', className)}
      style={{ ...(color && { color: colour(color) }), ...(lines && { WebkitLineClamp: lines }), ...style }}>
      {children}
    </Tag>
  )
}

export const Row = ({ className, ...props }) => <div {...props} className={join('row', className)} />

/** Something to press: a page link (to), an outside link (href) or a button. */
export function Press({ to, href, label, className, disabled, children, ...props }) {
  const common = { ...props, className: join('press', className), 'aria-label': label }
  if (to && !disabled) return <Link {...common} to={to}>{children}</Link>
  if (href && !disabled) {
    const url = safeHref(href)
    if (!url) return null
    const newTab = /^http/i.test(url)
    return <a {...common} href={url} {...(newTab && { target: '_blank', rel: 'noopener noreferrer' })}>{children}</a>
  }
  return <button type="button" {...common} disabled={disabled}>{children}</button>
}

export const Spinner = ({ large, label }) => <span className={join('spinner', large && 'spinner-large')} role={label ? 'status' : undefined} aria-label={label} />

/** kind: primary, gold, red, secondary or danger, like the app. */
export function Button({ title, kind = 'primary', icon, busy, disabled, className, ...props }) {
  return (
    <Press {...props} disabled={disabled || busy} aria-busy={busy || undefined} className={join('button', `button-${kind}`, className)}>
      {busy ? <Spinner /> : icon && <Icon name={icon} size={19} />}
      <Txt kind="label" className="button-text">{title}</Txt>
    </Press>
  )
}

export const IconButton = ({ icon, color, size, filled, className, ...props }) => (
  <Press {...props} className={join('icon-button', filled && 'icon-filled', className)}><Icon name={icon} color={filled ? 'onAccent' : color} size={size} /></Press>
)

/** A button that opens a file picker. */
export function FileButton({ accept, multiple, onFiles, ...props }) {
  const input = useRef(null)
  return (
    <>
      <Button {...props} onClick={() => input.current.click()} />
      <input ref={input} type="file" hidden accept={accept} multiple={multiple} onChange={(e) => {
        const files = [...e.target.files]
        e.target.value = '' // so the same file can be chosen again
        if (files.length) onFiles(files)
      }} />
    </>
  )
}

export function Field({ label, hint, multiline, value, onChange, className, ...props }) {
  const id = useId()
  const Tag = multiline ? 'textarea' : 'input'
  return (
    <div className="field">
      {label && <Txt kind="label" as="label" htmlFor={id}>{label}</Txt>}
      <Tag id={id} value={value} onChange={(e) => onChange(e.target.value)} aria-label={label ? undefined : props.placeholder}
        aria-describedby={hint ? `${id}-hint` : undefined} className={join('input', multiline && 'input-multiline', className)} {...props} />
      {hint && <Txt kind="small" color="muted" id={`${id}-hint`}>{hint}</Txt>}
    </div>
  )
}

/** Chips for one choice, or for several when value is an array. */
export function Choices({ label, options, value, onChange, scroll, optional }) {
  const id = useId()
  const many = Array.isArray(value)
  return (
    <div className={label ? 'field' : undefined} role="group" aria-labelledby={label ? id : undefined}>
      {label && <Txt kind="label" id={id}>{label}</Txt>}
      <div className={scroll ? 'chips-scroll' : 'chips'}>
        {options.map((option) => {
          const on = many ? value.includes(option.id) : value === option.id
          const press = () => {
            if (many) onChange(on ? value.filter((v) => v !== option.id) : [...value, option.id])
            else onChange(on && optional ? '' : option.id)
          }
          return (
            <Press key={option.id} aria-pressed={on} onClick={press} className={join('chip', on && 'chip-on')}>
              {on && many && <Icon name="check" size={16} />}
              <Txt kind="small">{option.name}</Txt>
            </Press>
          )
        })}
      </div>
    </div>
  )
}

/** Text tabs with a marigold underline, such as the feed choices. */
export function TextTabs({ options, value, onChange }) {
  return (
    <div className="text-tabs" role="tablist">
      {options.map((option) => {
        const on = value === option.id
        return (
          <Press key={option.id} role="tab" aria-selected={on} onClick={() => onChange(option.id)} className="text-tab">
            <Txt kind="label" color={on ? 'cream' : 'muted'}>{option.name}</Txt>
            <span className={join('underline', on && 'underline-on')} />
          </Press>
        )
      })}
    </div>
  )
}

/** A switch with its label. bare shows only the switch, for rows that show the label themselves. */
export function Toggle({ label, hint, value, onChange, disabled, bare }) {
  if (bare) {
    return (
      <Press role="switch" aria-checked={value} aria-label={label} disabled={disabled} onClick={() => onChange(!value)} className="bare-toggle">
        <span className={join('track', value && 'track-on')}><span className="thumb" /></span>
      </Press>
    )
  }
  return (
    <Press role="switch" aria-checked={value} disabled={disabled} onClick={() => onChange(!value)} className="row toggle">
      <span className="flex">
        <Txt>{label}</Txt>
        {hint && <Txt kind="small" color="muted">{hint}</Txt>}
      </span>
      <span className={join('track', value && 'track-on')}><span className="thumb" /></span>
    </Press>
  )
}

export function MenuItem({ icon, title, detail, danger, ...props }) {
  return (
    <Press {...props} className="menu-item">
      {icon && <span className="menu-icon"><Icon name={icon} size={20} color={danger ? 'bad' : 'accent'} /></span>}
      <span className="flex">
        <Txt kind="label" color={danger ? 'bad' : undefined}>{title}</Txt>
        {detail ? <Txt kind="small" color="muted">{detail}</Txt> : null}
      </span>
      <Icon name="chevron-right" size={18} color="muted" />
    </Press>
  )
}

export function Avatar({ person, size = 42 }) {
  const shape = { width: size, height: size, borderRadius: size / 2 }
  if (person?.avatar_url) return <img src={person.avatar_url} alt="" className="avatar" style={shape} />
  const initial = (person?.display_name ?? '?').trim().charAt(0)
  return (
    <span className={join('avatar avatar-empty', displayClass(initial))} style={{ ...shape, fontSize: size * 0.42, lineHeight: `${size * 0.75}px` }} aria-hidden="true">
      {initial}
    </span>
  )
}

/** Dark bands at the bottom of a picture, so text on top is easy to read. Twelve bands, like the app. */
const FADE = Array.from({ length: 12 }, (_, i) => Math.round(0.9 * ((i + 1) / 12) ** 1.4 * 100) / 100)
export const Fade = () => (
  <span className="fade" aria-hidden="true">{FADE.map((opacity) => <span key={opacity} style={{ opacity }} />)}</span>
)

/**
 * A picture, or a bold coloured poster with the title when there is none.
 * The title shrinks until its longest word fits on one line, like fitTitle in the app (done here in CSS).
 * bare: leave out the title on a coloured poster, because the caller shows its own.
 */
export function Art({ url, title, seed, className, style, children, fade, bare, drift, titleSize = 22, as: Tag = 'div', ...props }) {
  const [background, text] = posterColor(seed ?? title)
  const longest = Math.max(1, ...String(title ?? '').split(/\s+/).map((word) => [...word].length))
  return (
    <Tag {...props} className={join('art', drift && url && 'drift', className)} style={{ ...style, ...(!url && { background }) }}>
      {url ? <img src={url} alt={title ?? ''} loading="lazy" className="art-image" />
        : bare ? null : (
          <span className="art-title" aria-hidden="true">
            <Txt kind="heading" color={undefined} lines={4} style={{ color: text, '--largest': titleSize, '--longest': longest }} className="art-text">{title}</Txt>
          </span>
        )}
      {fade && <Fade />}
      {children}
    </Tag>
  )
}

// Posters narrower than this show only the title's first letter, because the whole title won't fit.
const SMALL_POSTER = 70

export function Poster({ url, title, width = 84, seed }) {
  const shape = { width, height: width * 1.5 }
  if (url || width >= SMALL_POSTER) return <Art url={url} title={title} seed={seed} titleSize={Math.max(11, width / 7)} className="poster" style={shape} />
  const [background, text] = posterColor(seed ?? title)
  const initial = [...(title ?? '?').trim()][0] ?? '?'
  return (
    <span role="img" aria-label={title} className="art poster poster-small" style={{ ...shape, background }}>
      <span className={displayClass(initial)} style={{ color: text, fontSize: width * 0.5, lineHeight: `${width * 0.8}px` }}>{initial}</span>
    </span>
  )
}

/**
 * A ticket stub for things you can book, join or claim. It has a dashed tear line with round notches,
 * and a small torn-off part on the right. Pass to, href or onClick to make it pressable.
 */
export function Ticket({ tone = 'accent', stub, children, label, className, ...props }) {
  const pressable = props.to || props.href || props.onClick
  const body = (
    <>
      <span className="ticket-main">{children}</span>
      <span className="tear" />
      <span className="ticket-stub">{stub ?? <Icon name="external-link" size={22} />}</span>
      <span className="notch notch-top" />
      <span className="notch notch-bottom" />
    </>
  )
  const look = join('ticket', `ticket-${tone}`, className)
  if (!pressable) return <div className={look} {...props}>{body}</div>
  return <Press {...props} label={label} className={look}>{body}</Press>
}

const TONES = {
  good: ['approved', 'active', 'paid', 'confirmed', 'completed', 'processed', 'rewarded', 'released', 'in_cinemas', 'overturned', 'fulfilled'],
  bad: ['rejected', 'failed', 'removed', 'suspended', 'disputed', 'hidden'],
}
export function Status({ value }) {
  const { t } = useApp()
  if (!value) return null
  const tone = Object.keys(TONES).find((key) => TONES[key].includes(value)) ?? 'wait'
  return <Txt kind="small" color={tone} className="strong">{t(`status.${value}`)}</Txt>
}

export const Notice = ({ children, bad }) => (
  <div className={join('notice', bad && 'notice-bad')} role={bad ? 'alert' : 'status'}><Txt color={bad ? 'bad' : 'wait'}>{children}</Txt></div>
)

export function Loading() {
  const { t } = useApp()
  return <div className="center"><Spinner large label={t('common.loading')} /></div>
}

export function Problem({ error, onRetry }) {
  const { t } = useApp()
  const errorText = useErrorText()
  return (
    <div className="center" role="alert">
      <Txt className="centered">{errorText(error)}</Txt>
      {onRetry && <Button kind="secondary" icon="refresh-cw" title={t('common.retry')} onClick={() => onRetry()} />}
    </div>
  )
}

export const Empty = ({ text, children }) => (
  <div className="center"><Txt color="muted" className="centered">{text}</Txt>{children}</div>
)

/** A page that handles loading and errors. */
export function Page({ result, children, className }) {
  if (result?.isPending) return <Loading />
  if (result?.error && !result.data) return <Problem error={result.error} onRetry={result.refetch} />
  return <div className={join('page', className)}>{children}</div>
}

export const Section = ({ title, action, children }) => (
  <section className="section">
    {title && (action ? <Row className="section-head"><Txt kind="heading" as="h2" className="flex">{title}</Txt>{action}</Row> : <Txt kind="heading" as="h2">{title}</Txt>)}
    {children}
  </section>
)
