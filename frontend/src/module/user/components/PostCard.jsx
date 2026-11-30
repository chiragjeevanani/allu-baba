import { Alert } from '@app/lib/alert'
import { memo, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { useNavigate } from 'react-router-dom'
import { api } from '../api/client'
import { useApp } from '../context/appContext'
import { useAction, useFormat, useGoBack, useMemberOnly, useUpdatePost } from '../hooks'
import { ANIMATED, EMOJI, shareText, video } from '../utils'
import { Pop } from './motion'
import { Avatar, Icon, IconButton, Poster, Press, Row, Status, Txt } from './ui'

// Matches mobile/src/components/PostCard.js, so change both together.

/** Members-only reactions bounce (see .emoji-animated), unless the browser asks for less motion. */
export const AnimatedEmoji = ({ type, size = 26 }) => (
  <span className={`emoji${type in ANIMATED ? ' emoji-animated' : ''}`} style={{ fontSize: size, lineHeight: `${size * 1.3}px` }} aria-hidden="true">{EMOJI[type]}</span>
)

function PostVideo({ media }) {
  const { t } = useApp()
  const active = useSyncExternalStore(video.subscribe, () => video.current() === media.id)
  const [failed, setFailed] = useState(false)
  if (failed) return <div className="video video-center"><Txt>{t('post.videoError')}</Txt></div>
  // Nothing downloads until the member presses play, which saves mobile data.
  if (!active) {
    return (
      <Press className="video video-center" label={t('post.play')} onClick={() => video.play(media.id)}>
        <span className="play"><Icon name="play" size={34} color="onAccent" /></span>
      </Press>
    )
  }
  return <video className="video" src={media.url} controls autoPlay playsInline onEnded={() => video.play(null)} onError={() => setFailed(true)} />
}

function PhotoViewer({ photo, onClose }) {
  const { t } = useApp()
  const ref = useRef(null)
  useEffect(() => {
    const element = ref.current
    if (!element.open) element.showModal()
    return () => element.close()
  }, [])
  return (
    <dialog ref={ref} className="viewer" aria-label={t('common.close')} onCancel={(e) => { e.preventDefault(); onClose() }}>
      <Press className="viewer-press" label={t('common.close')} onClick={onClose}><img src={photo.url} alt="" /></Press>
    </dialog>
  )
}

function Photos({ media }) {
  const { t } = useApp()
  const [open, setOpen] = useState(null)
  const first = media[0]
  // Very tall photos are cropped in the feed. Open one to see all of it.
  const aspectRatio = Math.max(0.8, (first.width || 4) / (first.height || 3))
  return (
    <>
      <div className={`photos${media.length > 1 ? ' photos-many' : ''}`}>
        {media.map((photo, index) => (
          <Press key={photo.id} className="photo" style={{ aspectRatio }} label={t('post.photo', { n: index + 1, total: media.length })} onClick={() => setOpen(photo)}>
            <img src={photo.url} alt="" loading="lazy" />
          </Press>
        ))}
      </div>
      {open && <PhotoViewer photo={open} onClose={() => setOpen(null)} />}
    </>
  )
}

function PostCard({ post, detail, club }) {
  const { t, pick, user } = useApp()
  const { ago } = useFormat()
  const navigate = useNavigate()
  const goBack = useGoBack()
  const memberOnly = useMemberOnly()
  const updatePost = useUpdatePost()
  const [choosing, setChoosing] = useState(false)
  const { author } = post
  const subscriber = Boolean(user?.subscription?.animated_reactions)

  const react = useAction((type) => (type ? api.put(`/reactions/post/${post.id}`, { reaction: type }) : api.del(`/reactions/post/${post.id}`)))
  const save = useAction((next) => (next ? api.put(`/posts/${post.id}/save`) : api.del(`/posts/${post.id}/save`)), { refresh: ['/posts/saved'] })
  const remove = useAction(() => api.del(`/posts/${post.id}`), { refresh: ['/posts', '/profiles'], onSuccess: () => detail && goBack() })
  const block = useAction(() => api.put(`/follows/blocked/${author.id}`), {
    refresh: ['/posts', '/profiles', '/fan-of-the-day', '/follows'], onSuccess: () => detail && goBack(),
  })

  // Reactions and saves show right away, and are undone if the server refuses them.
  function setReaction(type) {
    setChoosing(false)
    if (type in ANIMATED && !subscriber) {
      Alert.alert(t('reaction.membersOnly'), t('reaction.membersOnlyHint'), [
        { text: t('common.close'), style: 'cancel' },
        { text: t('membership.see'), onPress: () => navigate('/membership') },
      ])
      return
    }
    const before = { my_reaction: post.my_reaction, reaction_count: post.reaction_count }
    const next = type === post.my_reaction ? null : type
    updatePost(post.id, (p) => ({ my_reaction: next, reaction_count: p.reaction_count + (next ? 1 : 0) - (p.my_reaction ? 1 : 0) }))
    react.mutate(next, { onError: () => updatePost(post.id, () => before) })
  }
  function toggleSave() {
    const { saved } = post
    updatePost(post.id, () => ({ saved: !saved }))
    save.mutate(!saved, { onError: () => updatePost(post.id, () => ({ saved })) })
  }

  function openMenu() {
    const cancel = { text: t('common.cancel'), style: 'cancel' }
    if (post.is_mine) {
      Alert.alert(t('post.delete'), t('post.deleteHint'), [cancel, { text: t('common.delete'), style: 'destructive', onPress: () => remove.mutate() }])
      return
    }
    const report = { text: t('report.title'), onPress: () => memberOnly(() => navigate(`/report/post/${post.id}`)) }
    const confirmBlock = () => Alert.alert(t('profile.block'), t('profile.blockHint'), [
      cancel, { text: t('profile.block'), style: 'destructive', onPress: () => block.mutate() },
    ])
    const buttons = [cancel, { text: t('profile.block'), onPress: () => memberOnly(confirmBlock) }, report]
    const isClubAdmin = club?.membership?.role === 'admin' && club.membership.permissions.includes('content')
    const canHide = post.club && (isClubAdmin || club?.viewer?.can_hide)
    if (canHide) {
      const hide = () => navigate(`/clubs/${post.club.id}/posts/${post.id}/hide${isClubAdmin ? '' : '?super=1'}`)
      Alert.alert(t('post.options'), undefined, [
        cancel,
        { text: t('common.more'), onPress: () => Alert.alert(t('post.options'), undefined, buttons) },
        { text: t('club.hidePost'), onPress: hide },
      ])
    } else {
      Alert.alert(t('post.options'), undefined, buttons)
    }
  }

  const share = () => shareText([post.body, post.link_url, 'ALLU BABA'].filter(Boolean).join('\n\n'))
    .then((copied) => copied && Alert.alert(t('web.copied')))
    .catch(() => Alert.alert(t('error.generic')))
  const favourite = author.favourite && pick(author.favourite, 'name')
  const about = [author.city, favourite].filter(Boolean).join(' · ')

  return (
    <article className="card">
      <Row className="card-header">
        <Press to={`/u/${author.id}`} className="card-author">
          <Avatar person={author} size={44} />
          <span className="flex">
            <Txt kind="label" color="cream" lines={1}>{author.display_name}</Txt>
            <Txt kind="small" color="muted" lines={1}>@{author.username} · {ago(post.created_at)}</Txt>
            {about ? <Txt kind="small" color="accent" lines={1}>{about}</Txt> : null}
          </span>
        </Press>
        <IconButton icon="ellipsis-vertical" label={t('post.options')} onClick={openMenu} color="muted" />
      </Row>

      {(post.is_announcement || post.status === 'pending' || (post.club && !club)) && (
        <Row className="card-meta">
          {post.is_announcement && (
            <Row className="tag"><Icon name="megaphone" size={15} color="onAccent" /><Txt kind="small" color="onAccent" className="bold">{t('club.announcement')}</Txt></Row>
          )}
          {post.club && !club && <Press to={`/clubs/${post.club.id}`}><Txt kind="small" color="accent">{post.club.name}</Txt></Press>}
          {post.status === 'pending' && <Status value="pending" />}
        </Row>
      )}

      {post.body ? (
        detail
          ? <div className="card-body"><Txt className="body-text">{post.body}</Txt></div>
          : <Press to={`/posts/${post.id}`} className="card-body"><Txt lines={8} className="body-text">{post.body}</Txt></Press>
      ) : null}
      {post.link_url && (
        <Press href={post.link_url} className="card-link">
          <Icon name="link" size={18} color="accent" />
          <Txt kind="small" color="accent" lines={1} className="flex">{post.link_url.replace('https://', '')}</Txt>
          <Icon name="external-link" size={16} color="accent" />
        </Press>
      )}
      {post.kind === 'video' && post.media[0] && <PostVideo media={post.media[0]} />}
      {post.kind === 'photo' && post.media.length > 0 && <Photos media={post.media} />}
      {post.movie && (
        <Press to={`/movies/${post.movie.id}`} className="card-movie">
          <Poster url={post.movie.poster_url} title={pick(post.movie, 'title')} seed={post.movie.id} width={40} />
          <Txt kind="heading" lines={1} className="flex">{pick(post.movie, 'title')}</Txt>
          <Icon name="chevron-right" size={18} color="muted" />
        </Press>
      )}

      {choosing && (
        <Row className="reactions">
          {Object.keys(EMOJI).map((key) => (
            <Press key={key} label={t(`reaction.${key}`)} aria-pressed={post.my_reaction === key} onClick={() => setReaction(key)} className="reaction">
              <AnimatedEmoji type={key} size={24} />
              {key in ANIMATED && !subscriber && <span className="lock"><Icon name="lock" size={10} color="onAccent" /></span>}
            </Press>
          ))}
        </Row>
      )}
      <Row className="card-actions">
        <Press className="card-action" label={t('post.react', { n: post.reaction_count })} aria-expanded={choosing} onClick={() => memberOnly(() => setChoosing(!choosing))}>
          <Pop trigger={post.my_reaction}>{post.my_reaction ? <AnimatedEmoji type={post.my_reaction} size={20} /> : <Icon name="heart" size={22} color="muted" />}</Pop>
          <Txt kind="small" color="muted">{post.reaction_count}</Txt>
        </Press>
        {detail ? (
          <div className="card-action">
            <Icon name="message-circle" size={22} color="muted" /><Txt kind="small" color="muted">{post.comment_count}</Txt>
          </div>
        ) : (
          <Press to={`/posts/${post.id}`} className="card-action" label={t('post.comments', { n: post.comment_count })}>
            <Icon name="message-circle" size={22} color="muted" /><Txt kind="small" color="muted">{post.comment_count}</Txt>
          </Press>
        )}
        <span className="flex" />
        {/* Sharing would copy the text outside ALLU BABA, so posts in clubs can't be shared. */}
        {!post.club && <IconButton icon="share-2" size={21} color="muted" label={t('common.share')} onClick={share} />}
        <Pop trigger={post.saved}>
          <IconButton icon="bookmark" size={21} color={post.saved ? 'accent' : 'muted'} label={t(post.saved ? 'post.unsave' : 'post.save')} onClick={() => memberOnly(toggleSave)} />
        </Pop>
      </Row>
    </article>
  )
}

export default memo(PostCard)
