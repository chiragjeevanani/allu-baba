import { Alert } from '@app/lib/alert'
import { memo, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { useNavigate } from 'react-router-dom'
import { api } from '../api/client'
import { useApp } from '../context/appContext'
import { useAction, useFormat, useGoBack, useMemberOnly, useUpdatePost } from '../hooks'
import { isInstagram, translateUrl, youtubeId, youtubeThumb } from '@app/lib/video'
import { ANIMATED, compact, EMOJI, shareText, video } from '../utils'
import { Pop } from './motion'
import { Pill, Verified } from './brand'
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

/** A poll: tap an answer to vote. Once you have voted, each answer shows its share of the votes. */
function Poll({ post }) {
  const { t } = useApp()
  const memberOnly = useMemberOnly()
  const updatePost = useUpdatePost()
  const vote = useAction((optionId) => api.put(`/posts/${post.id}/vote`, { option_id: optionId }), {
    onSuccess: (next) => updatePost(post.id, () => ({ poll: next.poll })),
  })
  const { poll } = post
  const voted = Boolean(poll.my_vote)
  return (
    <div className="poll">
      {poll.question ? <Txt kind="label" color="cream">{poll.question}</Txt> : null}
      {poll.options.map((option) => {
        const share = poll.total ? Math.round((option.votes / poll.total) * 100) : 0
        const mine = poll.my_vote === option.id
        return (
          <Press key={option.id} role="radio" aria-checked={mine} label={voted ? `${option.text}, ${share}%` : option.text}
            disabled={vote.isPending || post.status !== 'published'} onClick={() => memberOnly(() => vote.mutate(option.id))}
            className={`poll-option${mine ? ' poll-mine' : ''}`}>
            {voted && <span className="poll-bar" style={{ width: `${share}%` }} />}
            <Txt color="cream" className="flex" lines={2}>{option.text}</Txt>
            {mine && <Icon name="circle-check" size={16} color="accent" />}
            {voted && <Txt kind="small" color="cream" className="bold">{share}%</Txt>}
          </Press>
        )
      })}
      <Txt kind="small" color="muted">{t(poll.total === 1 ? 'poll.vote' : 'poll.votes', { n: poll.total })}{voted ? ` · ${t('poll.change')}` : ''}</Txt>
    </div>
  )
}

/** Up to five gold stars for a film review. */
export const Stars = ({ value, size = 16 }) => (
  <span className="stars" aria-label={`${value} / 5`} style={{ fontSize: size }}>
    <span className="stars-on">{'★'.repeat(value)}</span><span className="stars-off">{'★'.repeat(5 - value)}</span>
  </span>
)

/** A YouTube link plays right in the post; an Instagram link shows as a card that opens Instagram. */
function LinkPreview({ url }) {
  const { t } = useApp()
  const [playing, setPlaying] = useState(false)
  const id = youtubeId(url)
  if (id) {
    return playing ? (
      <div className="video-link">
        <iframe src={`https://www.youtube-nocookie.com/embed/${id}?autoplay=1&rel=0`} title="YouTube" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowFullScreen />
      </div>
    ) : (
      <Press label={t('player.play')} onClick={() => setPlaying(true)} className="video-link">
        <img src={youtubeThumb(id)} alt="" loading="lazy" />
        <span className="video-play"><Icon name="play" size={26} /></span>
        <span className="video-brand">YouTube</span>
      </Press>
    )
  }
  const insta = isInstagram(url)
  return (
    <Press href={url} className={`card-link${insta ? ' insta-link' : ''}`}>
      <Icon name={insta ? 'camera' : 'link'} size={18} color={insta ? undefined : 'accent'} />
      <Txt kind="small" color={insta ? undefined : 'accent'} lines={1} className="flex">{insta ? t('post.instagram') : url.replace('https://', '')}</Txt>
      <Icon name="external-link" size={16} color={insta ? undefined : 'accent'} />
    </Press>
  )
}

function PostCard({ post, detail, club }) {
  const { t, pick, user, ready, language } = useApp()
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
      const confirmDelete = () => Alert.alert(t('post.delete'), t('post.deleteHint'), [cancel, { text: t('common.delete'), style: 'destructive', onPress: () => remove.mutate() }])
      Alert.alert(t('post.options'), undefined, [
        cancel,
        { text: t('common.delete'), style: 'destructive', onPress: confirmDelete },
        { text: t('post.edit'), onPress: () => navigate('/create', { state: { edit: post } }) },
      ])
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

  const countShare = () => api.post(`/posts/${post.id}/shares`)
    .then(({ share_count }) => updatePost(post.id, () => ({ share_count }))).catch(() => {})
  const share = () => shareText([post.body, post.link_url, 'ALLU BABA'].filter(Boolean).join('\n\n'))
    .then((copied) => { countShare(); if (copied) Alert.alert(t('web.copied')) })
    .catch(() => {})
  const follow = useAction(() => api.put(`/follows/${author.id}`), {
    refresh: ['/profiles'], onSuccess: ({ status }) => updatePost(post.id, (p) => ({ author: { ...p.author, follow_status: status } })),
  })
  const canFollow = ready && !post.is_mine && author.follow_status !== 'accepted'
  const designation = author.designation && pick(author.designation, 'name')
  const premiumReactions = (post.top_reactions ?? []).some((type) => type in ANIMATED)

  return (
    <article className={`card${detail ? ' card-detail' : ''}`}>
      <Row className="card-header">
        <Press to={`/u/${author.id}`} className="card-author">
          <span className="avatar-ring"><Avatar person={author} size={46} /></span>
          <span className="flex">
            <Row className="name-row">
              <Txt kind="label" color="cream" lines={1} className="shrink">{author.display_name}</Txt>
              {author.verified && <Verified size={16} label={t('post.verified')} />}
            </Row>
            <Txt kind="small" color="muted" lines={1}>@{author.username} · {ago(post.created_at)}{post.edited_at ? ` · ${t('post.edited')}` : ''}</Txt>
            {designation ? <Txt kind="small" color="accent" lines={1}>{designation}</Txt> : null}
          </span>
        </Press>
        {canFollow && (
          <Pill title={t(author.follow_status === 'pending' ? 'home.requested' : 'post.follow')} busy={follow.isPending}
            onClick={() => author.follow_status !== 'pending' && memberOnly(() => follow.mutate())} />
        )}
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

      {post.kind === 'review' && post.rating ? (
        <Row className="review-line"><Icon name="clapperboard" size={16} color="accent" /><Txt kind="small" color="accent" className="bold">{t('post.review')}</Txt><Stars value={post.rating} /></Row>
      ) : null}
      {post.body ? (
        detail
          ? <div className="card-body"><Txt className="body-text">{highlight(post.body, (tag) => navigate(`/search?tag=${encodeURIComponent(tag)}`))}</Txt></div>
          : <Press to={`/posts/${post.id}`} className="card-body"><Txt lines={8} className="body-text">{highlight(post.body, (tag) => navigate(`/search?tag=${encodeURIComponent(tag)}`))}</Txt></Press>
      ) : null}
      {/* Posts in another language can be read in the member's own, with Google Translate (free). */}
      {post.body && post.language && post.language !== language ? (
        <Press href={translateUrl(post.body, language)} className="translate-link"><Txt kind="small" color="accent" className="bold">{t('post.translate')}</Txt></Press>
      ) : null}
      {post.poll && <Poll post={post} />}
      {post.link_url && <LinkPreview url={post.link_url} />}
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
          <Pop trigger={post.my_reaction}>{post.my_reaction ? <AnimatedEmoji type={post.my_reaction} size={20} /> : <Icon name="heart" size={22} color="heart" />}</Pop>
          <Txt kind="small" color="cream" className="bold">{compact(post.reaction_count)}</Txt>
          {premiumReactions && <Icon name="crown" size={14} color="accent" />}
        </Press>
        {detail ? (
          <div className="card-action">
            <Icon name="message-circle" size={21} color="ink" /><Txt kind="small" color="cream">{compact(post.comment_count)}</Txt>
          </div>
        ) : (
          <Press to={`/posts/${post.id}`} className="card-action" label={t('post.comments', { n: post.comment_count })}>
            <Icon name="message-circle" size={21} color="ink" /><Txt kind="small" color="cream">{compact(post.comment_count)}</Txt>
          </Press>
        )}
        {/* Sharing would copy the text outside ALLU BABA, so posts in clubs can't be shared. */}
        {!post.club && (
          <Press className="card-action" label={`${t('common.share')}, ${t('post.shares', { n: post.share_count ?? 0 })}`} onClick={share}>
            <Icon name="forward" size={21} color="ink" /><Txt kind="small" color="cream">{compact(post.share_count ?? 0)}</Txt>
          </Press>
        )}
        <Pop trigger={post.saved}>
          <IconButton icon="bookmark" size={21} color={post.saved ? 'accent' : 'ink'} label={t(post.saved ? 'post.unsave' : 'post.save')} onClick={() => memberOnly(toggleSave)} />
        </Pop>
        <span className="flex" />
        {post.top_reactions?.length > 0 && (
          <span className="reaction-summary" role="img" aria-label={t('post.react', { n: post.reaction_count })}>
            {post.top_reactions.map((type) => <span key={type} className="summary-emoji" aria-hidden="true">{EMOJI[type]}</span>)}
            <Txt kind="small" color="cream" className="bold">+{compact(post.reaction_count)}</Txt>
          </span>
        )}
      </Row>
    </article>
  )
}

/** Shows hashtags and @names in gold. Hashtags open their posts. They sit inside the post's own link, so they can't be links. */
function highlight(text, onTag) {
  return text.split(/([#@][\p{L}\p{M}\p{N}_.]+)/u).map((part, i) => {
    if (!/^[#@]/.test(part) || part.length < 2) return part
    if (part[0] === '@') return <span key={i} className="hashtag">{part}</span>
    const open = (e) => { e.preventDefault(); e.stopPropagation(); onTag(part.slice(1).toLowerCase()) }
    return <span key={i} className="hashtag press" role="link" tabIndex={0} onClick={open} onKeyDown={(e) => e.key === 'Enter' && open(e)}>{part}</span>
  })
}

export default memo(PostCard)
