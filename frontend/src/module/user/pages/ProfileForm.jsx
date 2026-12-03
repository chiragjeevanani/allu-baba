import { Alert } from '@app/lib/alert'
import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api } from '../api/client'
import { Script } from '../components/brand'
import { Avatar, Button, Icon, IconButton, Notice, Press, Spinner, Toggle, Txt } from '../components/ui'
import { useApp } from '../context/appContext'
import { useAction, useErrorText, useFormat, useGet, useGoBack } from '../hooks'
import { handleOf, shrinkPhoto, socialUrl } from '../utils'

// The registration form the client sent on 2 Dec 2026. Editing a profile uses the same form.
// Matches mobile/src/screens/ProfileForm.js, so change both together.

const GENDERS = [['male', 'mars'], ['female', 'venus'], ['other', 'user-round']]

/** One line of the form: an icon, a label, and the value on the right. */
function FormRow({ icon, badge, label, hint, children, onClick, className = '' }) {
  const inner = (
    <>
      <span className="form-icon">{badge ?? <Icon name={icon} size={19} color="accent" />}</span>
      <span className="form-label">
        <Txt kind="small" lines={2}>{label}</Txt>
        {hint ? <Txt className="form-hint" color="muted" lines={3}>{hint}</Txt> : null}
      </span>
      <span className="form-value">{children}</span>
    </>
  )
  return onClick
    ? <Press onClick={onClick} label={label} className={`form-row ${className}`}>{inner}</Press>
    : <div className={`form-row ${className}`}>{inner}</div>
}

const RowInput = ({ onChange, ...props }) => <input className="form-input" onChange={(e) => onChange(e.target.value)} {...props} />

const Chosen = ({ text }) => (
  <span className="chosen"><Txt color={text ? 'cream' : 'muted'} lines={1} className="flex">{text}</Txt><Icon name="chevron-down" size={18} color="accent" /></span>
)

/** A list that rises from the bottom, for one choice or several. Locked options lead to the membership plans. */
function ChoiceSheet({ title, options, value, onChange, onClose, onLocked }) {
  const { t } = useApp()
  const many = Array.isArray(value)
  useEffect(() => {
    const close = (e) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', close)
    return () => window.removeEventListener('keydown', close)
  }, [onClose])
  return (
    <div className="sheet-wrap" role="dialog" aria-modal="true" aria-label={title}>
      <button type="button" className="sheet-shade" aria-label={t('common.close')} onClick={onClose} />
      <div className="sheet">
        <span className="sheet-handle" />
        <Txt kind="heading">{title}</Txt>
        <div className="sheet-list">
          {options.map((option) => {
            const on = many ? value.includes(option.id) : value === option.id
            const press = () => {
              if (option.locked) return onLocked()
              if (!many) { onChange(option.id); return onClose() }
              return onChange(on ? value.filter((v) => v !== option.id) : [...value, option.id])
            }
            return (
              <Press key={option.id} role={many ? 'checkbox' : 'radio'} aria-checked={on} onClick={press} className={`option${on ? ' option-on' : ''}`}>
                <Txt color={option.locked ? 'muted' : 'cream'} className="flex">{option.name}</Txt>
                {option.locked
                  ? <span className="plan-only"><Icon name="crown" size={14} color="accent" /><Txt kind="small" color="accent">{t('reg.planOnly')}</Txt></span>
                  : on && <Icon name="check" size={20} color="accent" />}
              </Press>
            )
          })}
        </div>
        {many && <Button title={t('common.save')} onClick={onClose} />}
      </div>
    </div>
  )
}

/** Small chips that scroll sideways, for favourite directors, movies and genres. */
function ChipRow({ options, value, onChange }) {
  return (
    <div className="form-chips">
      {options.map((option) => {
        const on = value.includes(option.id)
        return (
          <Press key={option.id} aria-pressed={on} onClick={() => onChange(on ? value.filter((v) => v !== option.id) : [...value, option.id])}
            className={`form-chip${on ? ' form-chip-on' : ''}`}>
            <Txt lines={1}>{option.name}</Txt>
          </Press>
        )
      })}
    </div>
  )
}

/** Round photos of the stars with an official fan club. The chosen one glows. */
function StarStrip({ value, onChange }) {
  const { t, pick } = useApp()
  const stars = useGet('/celebrities?fan_club=true&limit=50').data?.items ?? []
  const list = useRef(null)
  return (
    <div className="form-stars">
      <div className="form-star-list" ref={list} role="radiogroup" aria-label={t('reg.fanOf')}>
        {stars.map((star) => {
          const on = value === star.id
          return (
            <Press key={star.id} role="radio" aria-checked={on} onClick={() => onChange(star.id)} className="form-star">
              <span className={`form-star-ring${on ? ' form-star-on' : ''}`}>
                <Avatar person={{ display_name: pick(star, 'name'), avatar_url: star.photo_url }} size={58} />
                {on && <span className="form-star-check"><Icon name="check" size={12} color="onAccent" /></span>}
              </span>
              <Txt className="form-star-name" color={on ? 'accent' : 'ink'} lines={2}>{pick(star, 'name')}</Txt>
            </Press>
          )
        })}
      </div>
      <Press label={t('reg.moreStars')} onClick={() => list.current?.scrollBy({ left: 200, behavior: 'smooth' })} className="form-more">
        <Icon name="chevron-right" size={18} color="cream" />
      </Press>
    </div>
  )
}

const Instagram = () => <span className="brand-instagram"><Icon name="camera" size={13} color="ink" /></span>
const YouTube = () => <span className="brand-youtube"><Icon name="play" size={11} color="ink" /></span>

/** A hidden file input. camera asks phones to open the front camera. */
function PhotoInput({ inputRef, camera, onFile }) {
  return (
    <input ref={inputRef} type="file" hidden accept="image/*" {...(camera && { capture: 'user' })}
      onChange={(e) => { const [file] = e.target.files; e.target.value = ''; if (file) onFile(file) }} />
  )
}

export function ProfileForm({ mode }) {
  const register = mode === 'register'
  const { t, user, language, setLanguage, languages, setUser, signOut, pick } = useApp()
  const navigate = useNavigate()
  const goBack = useGoBack()
  const errorText = useErrorText()
  const { money } = useFormat()
  const designations = useGet('/designations').data?.items ?? []
  const directors = useGet('/celebrities?profession=director&limit=50').data?.items ?? []
  const plans = useGet('/subscriptions/plans').data
  const genres = useGet('/genres').data?.items ?? []
  const categories = useGet('/jobs/categories').data?.items ?? []
  const named = (list, field = 'name') => list.map((item) => ({ id: item.id, name: pick(item, field) }))
  const ids = (list) => (list ?? []).map((item) => item.id)
  const subscribed = Boolean(user.subscription)
  const camera = useRef(null)
  const gallery = useRef(null)
  const [sheet, setSheet] = useState(null)
  const [photo, setPhoto] = useState(user.avatar_url)
  const [form, setForm] = useState(() => ({
    display_name: register ? '' : user.display_name, username: register ? '' : user.username, designation_id: user.designation_id ?? '',
    city: user.city ?? '', show_city: user.show_city ?? true, is_private: user.is_private ?? false,
    gender: ['male', 'female', 'other'].includes(user.gender) ? user.gender : '', fan_of_celebrity_id: user.fan_of_celebrity_id ?? '',
    instagram: handleOf(user.instagram_url), youtube: handleOf(user.youtube_url), director_ids: ids(user.favourite_celebrities),
    movie_ids: ids(user.favourite_movies), genre_ids: ids(user.favourite_genres), job_category_ids: user.job_category_ids ?? [],
    interests: (user.interests ?? []).join(', '), bio: user.bio ?? '', referral_code: '', avatar_media_id: user.avatar_media_id ?? null,
  }))
  const set = (key) => (value) => setForm((current) => ({ ...current, [key]: value }))

  // New members start as a Fan.
  const designationId = form.designation_id || (register ? designations.find((d) => !d.subscribers_only)?.id ?? '' : '')

  const upload = useAction(async (file) => api.upload(await shrinkPhoto(file, 1024), 'avatar'), {
    onSuccess: (media) => { set('avatar_media_id')(media.id); setPhoto(media.url) },
  })
  const directorIds = ids(directors)
  const save = useAction(() => {
    // Stars followed elsewhere stay favourites. Only the directors shown here change.
    const others = ids(user.favourite_celebrities).filter((id) => !directorIds.includes(id))
    const body = {
      display_name: form.display_name, username: form.username, designation_id: designationId || null, city: form.city,
      show_city: form.show_city, is_private: form.is_private, preferred_language: language, gender: form.gender,
      fan_of_celebrity_id: form.fan_of_celebrity_id, instagram_url: socialUrl(form.instagram, 'instagram'), youtube_url: socialUrl(form.youtube, 'youtube'),
      celebrity_ids: [...others, ...form.director_ids.filter((id) => directorIds.includes(id))], movie_ids: form.movie_ids, genre_ids: form.genre_ids,
      job_category_ids: form.job_category_ids, interests: form.interests.split(',').map((x) => x.trim()).filter(Boolean).slice(0, 15),
      avatar_media_id: form.avatar_media_id,
    }
    if (!register) return api.patch('/users/me', { ...body, bio: form.bio })
    const code = form.referral_code.trim()
    return api.post('/users/me/onboarding', { ...body, accept_terms: true, ...(code && { referral_code: code }) })
  }, {
    quiet: true, refresh: ['/profiles', '/posts'],
    onSuccess: (updated) => {
      setUser(updated)
      if (!register) goBack()
      // A paid plan chosen while signing up opens the membership plans.
      else if (form.plan_id) navigate('/membership')
    },
  })
  const leave = useAction(() => signOut())
  const complete = form.display_name.trim().length >= 2 && form.username.trim().length >= 3 && form.gender && form.fan_of_celebrity_id

  const designation = designations.find((d) => d.id === designationId)
  const designationOptions = designations.map((d) => ({ id: d.id, name: pick(d, 'name'), locked: d.subscribers_only && !subscribed && d.id !== user.designation_id }))
  const languageName = languages.find((l) => l.code === language)?.native_name
  const jobNames = named(categories).filter((c) => form.job_category_ids.includes(c.id)).map((c) => c.name)
  // Plans can only be bought after signing up.
  const lockedHint = () => Alert.alert(t('reg.planOnly'), t('reg.planOnlyHint'), [
    { text: t('common.close'), style: 'cancel' },
    ...(register ? [] : [{ text: t('membership.see'), onPress: () => navigate('/membership') }]),
  ])

  return (
    <div className="profile-form">
      {register && (
        <div className="form-header">
          <IconButton icon="chevron-left" size={26} color="cream" label={t('settings.signOut')} onClick={() => leave.mutate()} />
          <h1 className="form-title txt txt-label">{t('reg.title')}</h1>
          <Script size={15} className="form-tagline">{t('reg.tagline')}</Script>
        </div>
      )}
      <div className="form-content">
        <div className="photo-row">
          <Press label={t('reg.choosePhoto')} onClick={() => gallery.current.click()} className="form-photo">
            {photo ? <img src={photo} alt="" /> : (
              <span className="form-photo-empty"><Icon name="camera" size={30} color="cream" /><Txt kind="small" color="cream">{t('reg.choosePhoto')}</Txt></span>
            )}
            {upload.isPending && <span className="form-photo-busy"><Spinner /></span>}
          </Press>
          <div className="photo-side">
            <Txt kind="small" color="muted">{t('reg.photoHint')}</Txt>
            <div className="photo-pair">
              <Press onClick={() => camera.current.click()} className="photo-choice"><Icon name="camera" size={17} color="cream" /><Txt kind="small" color="cream" className="bold">{t('reg.camera')}</Txt></Press>
              <Press onClick={() => gallery.current.click()} className="photo-choice"><Icon name="image" size={17} color="cream" /><Txt kind="small" color="cream" className="bold">{t('reg.gallery')}</Txt></Press>
            </div>
          </div>
          <PhotoInput inputRef={camera} camera onFile={(f) => upload.mutate(f)} />
          <PhotoInput inputRef={gallery} onFile={(f) => upload.mutate(f)} />
        </div>

        <FormRow icon="phone" label={t('reg.phone')}>
          <span className="chosen"><Txt color="cream" className="flex">{user.phone?.replace(/^\+91/, '')}</Txt><span role="img" aria-label={t('reg.verified')}><Icon name="circle-check" size={20} color="good" /></span></span>
        </FormRow>
        <FormRow icon="user" label={t('reg.name')}>
          <RowInput value={form.display_name} onChange={set('display_name')} maxLength={60} autoComplete="name" aria-label={t('reg.name')} />
        </FormRow>
        <FormRow icon="star" label={t('reg.displayName')}>
          <RowInput value={form.username} onChange={(v) => set('username')(v.replace(/\s/g, ''))} maxLength={30} autoCapitalize="none" autoCorrect="off"
            spellCheck={false} placeholder={t('reg.displayNameHint')} aria-label={t('reg.displayName')} />
        </FormRow>
        <FormRow icon="briefcase-business" label={t('reg.designation')} onClick={() => setSheet('designation')}>
          <Chosen text={designation ? pick(designation, 'name') : t('reg.choose')} />
        </FormRow>
        <FormRow icon="map-pin" label={t('reg.city')}>
          <RowInput value={form.city} onChange={set('city')} maxLength={80} aria-label={t('reg.city')} />
        </FormRow>
        <FormRow icon="map-pin" label={t('reg.showCity')} hint={t('reg.showCityHint')} className="form-row-toggle">
          <Toggle bare label={t('reg.showCity')} value={form.show_city} onChange={set('show_city')} />
        </FormRow>
        <FormRow icon="lock" label={t('reg.private')} hint={t('reg.privateHint')} className="form-row-toggle">
          <Toggle bare label={t('reg.private')} value={form.is_private} onChange={set('is_private')} />
        </FormRow>
        <FormRow icon="globe" label={t('reg.language')} onClick={() => setSheet('language')}>
          <Chosen text={languageName} />
        </FormRow>
        <FormRow icon="venus-and-mars" label={t('reg.gender')} className="form-row-gender">
          <span className="genders" role="radiogroup" aria-label={t('reg.gender')}>
            {GENDERS.map(([id, icon]) => (
              <Press key={id} role="radio" aria-checked={form.gender === id} onClick={() => set('gender')(id)} className={`gender${form.gender === id ? ' gender-on' : ''}`}>
                <Icon name={icon} size={18} />
                <Txt className="gender-text">{t(`gender.${id}`)}</Txt>
              </Press>
            ))}
          </span>
        </FormRow>

        <div className="fan-title"><Icon name="star" size={17} color="accent" /><Txt kind="label" color="cream">{t('reg.fanOf')}</Txt></div>
        <StarStrip value={form.fan_of_celebrity_id} onChange={set('fan_of_celebrity_id')} />

        <FormRow badge={<Instagram />} label={t('reg.instagram')}>
          <RowInput value={form.instagram} onChange={set('instagram')} autoCapitalize="none" spellCheck={false} placeholder="name" aria-label={t('reg.instagram')} />
        </FormRow>
        <FormRow badge={<YouTube />} label={t('reg.youtube')}>
          <RowInput value={form.youtube} onChange={set('youtube')} autoCapitalize="none" spellCheck={false} placeholder="@channel" aria-label={t('reg.youtube')} />
        </FormRow>
        <FormRow icon="star" label={t('reg.directors')} className="form-row-chips">
          <ChipRow options={named(directors)} value={form.director_ids} onChange={set('director_ids')} />
        </FormRow>
        <FormRow icon="drama" label={t('reg.genres')} className="form-row-chips">
          <ChipRow options={named(genres)} value={form.genre_ids} onChange={set('genre_ids')} />
        </FormRow>
        <FormRow icon="heart" label={t('reg.interests')}>
          <RowInput value={form.interests} onChange={set('interests')} placeholder={t('reg.interestsHint')} aria-label={t('reg.interests')} />
        </FormRow>
        <FormRow icon="bell" label={t('reg.jobs')} onClick={() => (subscribed ? setSheet('jobs') : Alert.alert(t('reg.planOnly'), t('reg.jobsLocked')))}>
          {subscribed
            ? <Chosen text={jobNames.length > 1 ? t('reg.chosen', { first: jobNames[0], n: jobNames.length - 1 }) : jobNames[0] ?? t('reg.choose')} />
            : <span className="chosen"><Icon name="crown" size={16} color="accent" /><Txt kind="small" color="accent" className="flex">{t('reg.planOnly')}</Txt><Icon name="lock" size={16} color="muted" /></span>}
        </FormRow>
        {register ? (
          <FormRow icon="gift" label={t('reg.referral')}>
            <RowInput value={form.referral_code} onChange={(v) => set('referral_code')(v.toUpperCase())} maxLength={20} placeholder={t('common.optional')} aria-label={t('reg.referral')} />
          </FormRow>
        ) : (
          <FormRow icon="pencil" label={t('profile.bio')}>
            <textarea className="form-input form-textarea" value={form.bio} onChange={(e) => set('bio')(e.target.value)} maxLength={300} aria-label={t('profile.bio')} />
          </FormRow>
        )}

        {register && plans?.enabled && plans.items.length > 0 && (
          <div className="reg-plans">
            <div className="reg-plan-title"><Icon name="crown" size={18} color="accent" /><Txt kind="label" color="cream">{t('reg.plan')}</Txt></div>
            <div className="reg-plan-row" role="radiogroup" aria-label={t('reg.plan')}>
              {[{ id: '', name: t('reg.planFree'), price: 0 }, ...plans.items].map((plan, i) => {
                const on = (form.plan_id ?? '') === plan.id
                return (
                  <Press key={plan.id || 'free'} role="radio" aria-checked={on} onClick={() => set('plan_id')(plan.id)} className={`reg-plan${on ? ' reg-plan-on' : ''}`}>
                    {i === 1 && <span className="reg-recommended">{t('reg.recommended')}</span>}
                    <Txt kind="label" color={on ? 'accent' : 'cream'} lines={1}>{plan.id ? pick(plan, 'name') : plan.name}</Txt>
                    <Txt className="reg-plan-price" color="cream">{plan.id ? t('reg.perMonth', { price: money(plan.price) }) : money(0)}</Txt>
                    {!plan.id && <Txt className="reg-plan-note" color="muted">{t('reg.limited')}</Txt>}
                  </Press>
                )
              })}
            </div>
            {form.plan_id ? <Txt kind="small" color="muted">{t('reg.planNext')}</Txt> : null}
          </div>
        )}
        {save.error && <Notice bad>{errorText(save.error)}</Notice>}
        <Button title={register ? t('reg.register') : t('common.save')} icon={register ? 'user-plus' : 'check'} busy={save.isPending}
          onClick={() => (complete ? save.mutate() : Alert.alert(t('reg.missing')))} className="form-submit" />
        {register && (
          <Txt kind="small" color="muted" className="centered">
            {t('reg.agree')}{' '}
            <Press to="/legal/terms" className="inline-link"><Txt kind="small" color="accent" as="span">{t('reg.terms')}</Txt></Press>{' '}
            {t('reg.and')}{' '}
            <Press to="/legal/privacy" className="inline-link"><Txt kind="small" color="accent" as="span">{t('legal.privacy')}</Txt></Press>
            {t('reg.agreeEnd')}
          </Txt>
        )}
      </div>

      {sheet === 'designation' && (
        <ChoiceSheet title={t('reg.designation')} options={designationOptions} value={designationId} onChange={set('designation_id')} onClose={() => setSheet(null)} onLocked={lockedHint} />
      )}
      {sheet === 'language' && (
        <ChoiceSheet title={t('reg.language')} options={languages.map((l) => ({ id: l.code, name: l.native_name }))} value={language} onChange={setLanguage} onClose={() => setSheet(null)} />
      )}
      {sheet === 'jobs' && (
        <ChoiceSheet title={t('reg.jobs')} options={named(categories)} value={form.job_category_ids} onChange={set('job_category_ids')} onClose={() => setSheet(null)} />
      )}
    </div>
  )
}

export const OnboardingPage = () => <ProfileForm mode="register" />
export const EditProfilePage = () => <ProfileForm mode="edit" />
