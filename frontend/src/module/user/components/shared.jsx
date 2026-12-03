import { useApp } from '../context/appContext'
import { useGet } from '../hooks'
import { Avatar, Button, Choices, Field, Icon, Press, Row, Ticket, Txt } from './ui'

export function CodeField({ value, onChange, ...props }) {
  const { t } = useApp()
  return (
    <Field label={t('auth.code')} value={value} onChange={(text) => onChange(text.replace(/\D/g, ''))}
      inputMode="numeric" autoComplete="one-time-code" maxLength={6} className="code" {...props} />
  )
}

export function LanguageChoice({ label }) {
  const { languages, language, setLanguage } = useApp()
  return <Choices label={label} options={languages.map((l) => ({ id: l.code, name: l.native_name }))} value={language} onChange={setLanguage} />
}

export function PersonRow({ person, children }) {
  return (
    <Row className="person">
      <Press to={`/u/${person.id}`} className="person-main">
        <Avatar person={person} />
        <span className="flex">
          <Txt kind="label" lines={1}>{person.display_name}</Txt>
          <Txt kind="small" color="muted" lines={1}>@{person.username}{person.city ? ` · ${person.city}` : ''}</Txt>
        </span>
      </Press>
      {children}
    </Row>
  )
}

/** A button that opens an official site or app. */
export const LinkButton = ({ url, title, kind = 'secondary' }) => <Button kind={kind} icon="external-link" title={title} href={url} />

export function FanOfTheDayBanner() {
  const { t } = useApp()
  const fans = useGet('/fan-of-the-day').data?.items ?? []
  // The showpiece of the day: a poster-red ticket stub.
  return fans.map((fan) => (
    <div key={fan.id} className="fan-banner-wrap">
    <Ticket tone="red" to={`/u/${fan.user_id}`} label={`${t('discover.FanOfTheDay')}: ${fan.display_name}`} className="fan-banner"
      stub={<span className="wiggle"><Icon name="trophy" color="onRed" size={32} /></span>}>
      <Row className="fan">
        <span className="ring"><Avatar person={fan} size={68} /></span>
        <span className="flex">
          <Txt kind="small" color="onRed" className="bold">{t('discover.FanOfTheDay')}</Txt>
          <Txt kind="title" color="onRed" lines={2}>{fan.display_name}</Txt>
        </span>
      </Row>
      {fan.message || fan.city ? <Txt color="onRed" lines={2} className="quote">{fan.message || fan.city}</Txt> : null}
    </Ticket>
    {/* Fans of the Day can promote their Instagram page. */}
    {fan.instagram_url ? <Button kind="secondary" icon="camera" title={t('fotd.instagram')} href={fan.instagram_url} className="fan-instagram" /> : null}
    </div>
  ))
}


/** Members choose the one star they're the biggest fan of, and join that star's official fan club. */
export function StarPicker({ value, onChange }) {
  const { t, pick } = useApp()
  const stars = useGet('/celebrities?fan_club=true&limit=50').data?.items ?? []
  return (
    <div className="field" role="radiogroup" aria-labelledby="star-picker">
      <Txt kind="label" id="star-picker">{t('onboarding.fanOf')}</Txt>
      <Txt kind="small" color="muted">{t('onboarding.fanOfHint')}</Txt>
      <div className="stars">
        {stars.map((star) => {
          const on = value === star.id
          return (
            <Press key={star.id} role="radio" aria-checked={on} onClick={() => onChange(star.id)} className="star">
              <span className={`star-ring${on ? ' star-on' : ''}`}>
                <Avatar person={{ display_name: pick(star, 'name'), avatar_url: star.photo_url }} size={72} />
                {on && <span className="star-check"><Icon name="check" size={14} color="onAccent" /></span>}
              </span>
              <Txt kind="small" color={on ? 'accent' : 'ink'} lines={2} className="centered">{pick(star, 'name')}</Txt>
            </Press>
          )
        })}
      </div>
    </div>
  )
}

export function SocialFields({ form, set }) {
  const { t } = useApp()
  return (
    <>
      <Field label={t('profile.instagram')} value={form.instagram_url ?? ''} onChange={set('instagram_url')} placeholder="https://www.instagram.com/…"
        type="url" autoCapitalize="none" hint={t('common.optional')} />
      <Field label={t('profile.youtube')} value={form.youtube_url ?? ''} onChange={set('youtube_url')} placeholder="https://www.youtube.com/@…"
        type="url" autoCapitalize="none" hint={t('common.optional')} />
    </>
  )
}
