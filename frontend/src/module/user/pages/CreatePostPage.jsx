import { Alert } from '@app/lib/alert'
import { useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { api } from '../api/client'
import { GoldCard, Verified } from '../components/brand'
import { Avatar, Button, Choices, Icon, IconButton, Loading, Notice, Press, Problem, Toggle, Txt } from '../components/ui'
import { useApp } from '../context/appContext'
import { useAction, useErrorText, useGet, useGoBack } from '../hooks'
import { shrinkPhoto } from '../utils'

// Create Post from the client's Excel sheet: where it goes, gallery, camera, links, previews and drafts.
// Matches mobile/src/screens/CreatePost.js, so change both together.

const LIMIT = 2000
const DRAFT = 'post_draft'
const readDraft = () => { try { return JSON.parse(localStorage.getItem(DRAFT) ?? 'null') } catch { return null } }
const writeDraft = (draft) => { try { localStorage.setItem(DRAFT, JSON.stringify(draft)); return true } catch { return false } }
const clearDraft = () => { try { localStorage.removeItem(DRAFT) } catch { /* storage can be blocked */ } }

function Choice({ icon, title, onClick, disabled }) {
  return (
    <Press onClick={onClick} disabled={disabled} label={title} className="create-choice">
      <Icon name={icon} size={24} color="accent" />
      <Txt className="create-choice-text" color="cream">{title}</Txt>
    </Press>
  )
}

function CreatePost({ startClub, startMovie }) {
  const { t, pick, user } = useApp()
  const goBack = useGoBack()
  const errorText = useErrorText()
  const fromDraft = !startClub && !startMovie ? readDraft() : null
  const [club, setClub] = useState(startClub)
  const [body, setBody] = useState(fromDraft?.body ?? '')
  const [link, setLink] = useState(fromDraft?.link ?? '')
  const [showLink, setShowLink] = useState(Boolean(fromDraft?.link))
  const [movie, setMovie] = useState(startMovie ?? '')
  const [announcement, setAnnouncement] = useState(false)
  const [files, setFiles] = useState(fromDraft?.files ?? []) // { key, uri, kind, id, error }
  const [saved, setSaved] = useState(false)
  const gallery = useRef(null)
  const video = useRef(null)
  const camera = useRef(null)
  const movies = useGet('/movies?limit=20').data?.items ?? []
  const myClubs = (useGet('/fan-clubs?mine=true&limit=50').data?.items ?? []).filter((c) => c.membership?.status === 'active')
  const uploading = files.some((f) => !f.id && !f.error)
  const hasVideo = files.some((f) => f.kind === 'video')

  // Saves a draft a moment after typing stops.
  useEffect(() => {
    const timer = setTimeout(() => {
      const kept = files.filter((f) => f.id).map(({ key, kind, id, uri }) => ({ key, kind, id, uri: uri.startsWith('blob:') ? '' : uri }))
      if (body || link || kept.length) setSaved(writeDraft({ body, link, files: kept }))
    }, 800)
    return () => clearTimeout(timer)
  }, [body, link, files])

  // One at a time, because the server limits how many uploads it handles at once.
  async function addFiles(chosen) {
    const added = chosen.slice(0, 6 - files.length).map((file, i) => ({
      key: `${Date.now()}-${i}`, uri: URL.createObjectURL(file), kind: file.type.startsWith('video') ? 'video' : 'photo', file,
    }))
    setFiles((all) => [...all, ...added])
    for (const { key, file } of added) {
      const update = (change) => setFiles((all) => all.map((f) => (f.key === key ? { ...f, ...change } : f)))
      try {
        const media = await api.upload(await shrinkPhoto(file), 'post')
        update({ id: media.id, uri: media.url ?? '' })
      } catch (error) {
        update({ error })
      }
    }
  }
  const input = (ref, accept, extra = {}) => (
    <input ref={ref} type="file" hidden accept={accept} {...extra}
      onChange={(e) => { const chosen = [...e.target.files]; e.target.value = ''; if (chosen.length) addFiles(chosen) }} />
  )

  const publish = useAction(() => api.post('/posts', {
    body: body.trim(),
    media_ids: files.filter((f) => f.id).map((f) => f.id),
    ...(link.trim() && { link_url: link.trim() }),
    ...(movie && { movie_id: movie }),
    ...(club && { club_id: club.id, is_announcement: announcement }),
  }), {
    refresh: ['/posts', '/profiles', '/points', '/club-categories'],
    onSuccess: (post) => {
      clearDraft()
      goBack()
      if (post.status === 'pending') Alert.alert(t('post.inReview'))
    },
  })
  const failed = files.find((f) => f.error)
  const ready = body.trim() || link.trim() || files.some((f) => f.id)
  const canAnnounce = club?.membership?.role === 'admin' && club.membership.permissions?.includes('publish')

  return (
    <div className="create-post">
      {saved && <span className="draft-saved"><Icon name="circle-check" size={16} color="good" /><Txt kind="small">{t('create.draftSaved')}</Txt></span>}
      <GoldCard className="create-editor">
        <div className="create-author">
          <span className="avatar-ring"><Avatar person={user} size={40} /></span>
          <Txt kind="label" color="cream" lines={1}>{user?.display_name}</Txt>
          {user?.subscription?.verified_badge && <Verified size={16} label={t('post.verified')} />}
        </div>
        <textarea className="create-input" value={body} onChange={(e) => setBody(e.target.value)} placeholder={t('create.placeholder')} maxLength={LIMIT}
          autoFocus aria-label={t('create.placeholder')} />
        <Txt kind="small" color="muted" className="create-counter">{body.length}/{LIMIT}</Txt>
      </GoldCard>

      <div className="create-targets">
        <Press onClick={() => setClub(null)} className={`create-target${club ? '' : ' create-target-on'}`}>
          <Icon name="globe" size={17} color="cream" />
          <Txt kind="small" color="cream" lines={1}>{t('create.postTo')} <span className="hashtag bold">{t('create.everyone')}</span></Txt>
        </Press>
        <label className={`create-target${club ? ' create-target-on' : ''}`}>
          <Icon name="users-round" size={17} color="cream" />
          <select value={club?.id ?? ''} onChange={(e) => setClub(myClubs.find((c) => c.id === e.target.value) ?? null)} aria-label={t('create.chooseClub')}>
            <option value="">{t('create.chooseClub')}</option>
            {myClubs.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </label>
      </div>

      <div className="create-choices">
        <Choice icon="image" title={t('create.photo')} disabled={uploading || files.length >= 6 || hasVideo} onClick={() => gallery.current.click()} />
        <Choice icon="circle-play" title={t('create.video')} disabled={uploading || files.length > 0} onClick={() => video.current.click()} />
        <Choice icon="camera" title={t('create.camera')} disabled={uploading || files.length >= 6 || hasVideo} onClick={() => camera.current.click()} />
        <Choice icon="link" title={t('create.link')} onClick={() => setShowLink(!showLink)} />
      </div>
      {input(gallery, 'image/jpeg,image/png,image/webp', { multiple: true })}
      {input(video, 'video/mp4')}
      {input(camera, 'image/*,video/mp4', { capture: 'environment' })}

      {showLink && (
        <input className="create-link" value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://www.instagram.com/… or https://youtu.be/…"
          inputMode="url" autoCapitalize="none" spellCheck={false} aria-label={t('post.link')} />
      )}

      {files.length > 0 && (
        <GoldCard className="create-previews">
          {files.map((file) => (
            <div key={file.key} className="create-preview">
              {file.kind === 'photo' && file.uri ? <img src={file.uri} alt="" /> : <span className="create-video"><Icon name="play" size={28} color="cream" /></span>}
              {!file.id && !file.error && <span className="create-uploading"><Txt kind="small" color="cream">{t('post.uploading')}</Txt></span>}
              <span className="create-remove"><IconButton icon="x" size={16} color="cream" label={t('common.remove')} onClick={() => setFiles((all) => all.filter((f) => f.key !== file.key))} /></span>
            </div>
          ))}
        </GoldCard>
      )}
      {failed && <Notice bad>{errorText(failed.error)}</Notice>}

      {movies.length > 0 && <Choices scroll optional label={t('post.movie')} options={movies.map((m) => ({ id: m.id, name: pick(m, 'title') }))} value={movie} onChange={setMovie} />}
      {canAnnounce && <Toggle label={t('club.makeAnnouncement')} hint={t('club.makeAnnouncementHint')} value={announcement} onChange={setAnnouncement} />}

      <Button icon="send" title={t('create.publish')} busy={publish.isPending} disabled={!ready || uploading} onClick={() => publish.mutate()} className="create-publish" />
      <Button kind="secondary" icon="save" title={t('create.saveDraft')} disabled={!ready} onClick={() => { writeDraft({ body, link, files: files.filter((f) => f.id) }); goBack() }} className="create-draft" />
    </div>
  )
}

export function CreatePostPage() {
  const [params] = useSearchParams()
  const clubId = params.get('club')
  const club = useGet(`/fan-clubs/${clubId}`, { enabled: Boolean(clubId) })
  if (clubId && club.isPending) return <Loading />
  if (clubId && club.error) return <Problem error={club.error} onRetry={club.refetch} />
  return <CreatePost startClub={clubId ? club.data : null} startMovie={params.get('movie')} />
}
