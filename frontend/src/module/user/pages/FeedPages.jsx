import { Alert } from '@app/lib/alert'
import { useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { api, query } from '../api/client'
import PagedList from '../components/PagedList'
import PostCard from '../components/PostCard'
import { FanOfTheDayBanner, PersonRow } from '../components/shared'
import { Avatar, Button, Choices, Field, FileButton, IconButton, Loading, Notice, Page, Press, Problem, Row, Status, TextTabs, Toggle, Txt } from '../components/ui'
import { useApp } from '../context/appContext'
import { useAction, useDelayed, useErrorText, useFormat, useGet, useGoBack, useMemberOnly, usePaged } from '../hooks'
import { shrinkPhoto } from '../utils'

const renderPost = (post) => <PostCard post={post} />

function Banner({ banner }) {
  const { pick } = useApp()
  const content = (
    <>
      {banner.image_url && <img src={banner.image_url} alt="" className="banner-image" />}
      <Txt kind="label" className="banner-text">{pick(banner, 'title')}</Txt>
    </>
  )
  return banner.link_url ? <Press href={banner.link_url} className="banner">{content}</Press> : <div className="banner">{content}</div>
}

function FeedHeader({ feed, setFeed }) {
  const { t, banners, ready } = useApp()
  const navigate = useNavigate()
  const trending = useGet('/posts/trending').data?.items ?? []
  const feeds = ready ? ['for_you', 'following', 'latest', 'popular'] : ['latest', 'popular']
  return (
    <div>
      {banners.map((banner) => <Banner key={banner.id} banner={banner} />)}
      {/* The side panel shows these on very wide screens. */}
      <div className="without-rail"><FanOfTheDayBanner /></div>
      <TextTabs options={feeds.map((id) => ({ id, name: t(`feed.${id}`) }))} value={feed} onChange={setFeed} />
      {trending.length > 0 && (
        <div className="without-rail">
          <Choices scroll options={trending.map((x) => ({ id: x.tag, name: `#${x.tag}` }))} value="" onChange={(tag) => navigate(`/search${query({ tag })}`)} />
        </div>
      )}
    </div>
  )
}

export function HomePage() {
  const { t, ready } = useApp()
  // Kept in the address, so going back to Home shows the same feed.
  const [params, setParams] = useSearchParams()
  const chosen = params.get('feed')
  const allowed = ready ? ['for_you', 'following', 'latest', 'popular'] : ['latest', 'popular']
  const feed = allowed.includes(chosen) ? chosen : allowed[0]
  return (
    <PagedList result={usePaged('/posts', { feed })} gap={false} renderItem={renderPost} empty={t(feed === 'following' ? 'feed.emptyFollowing' : 'feed.empty')}
      header={<FeedHeader feed={feed} setFeed={(next) => setParams({ feed: next }, { replace: true })} />} />
  )
}

export function SavedPage() {
  const { t } = useApp()
  return <PagedList result={usePaged('/posts/saved')} gap={false} renderItem={renderPost} empty={t('post.noSaved')} />
}

export function SearchPage() {
  const [params] = useSearchParams()
  const tag = params.get('tag')
  // A new topic starts a new search.
  return <Search key={tag} tag={tag} />
}

function Search({ tag }) {
  const { t } = useApp()
  const [text, setText] = useState(tag ? `#${tag}` : '')
  const [kind, setKind] = useState('posts')
  const q = useDelayed(text.trim())
  const isTag = q.startsWith('#')
  const enabled = q.length >= 2
  const posts = usePaged('/posts', isTag ? { tag: q.slice(1) } : { q }, { enabled: enabled && kind === 'posts' })
  const people = usePaged('/profiles', { q: q.replace(/^[#@]/, '') }, { enabled: enabled && kind === 'people' })
  return (
    <div className="screen">
      <div className="search-panel">
        <Field placeholder={t('search.hint')} value={text} onChange={setText} autoFocus={!tag} type="search" maxLength={50} />
        <Choices options={['posts', 'people'].map((id) => ({ id, name: t(`search.${id}`) }))} value={kind} onChange={setKind} />
      </div>
      {!enabled ? <Txt color="muted" className="padded">{t('search.start')}</Txt>
        : kind === 'posts' ? <PagedList result={posts} gap={false} renderItem={renderPost} empty={t('search.none')} />
          : <PagedList result={people} gap={false} empty={t('search.none')} renderItem={(person) => <PersonRow person={person} />} />}
    </div>
  )
}

function Comment({ comment, postId, onReply, isReply }) {
  const { t } = useApp()
  const { ago } = useFormat()
  const navigate = useNavigate()
  const memberOnly = useMemberOnly()
  const [open, setOpen] = useState(false)
  const replies = usePaged(`/posts/${postId}/comments`, { parent_id: comment.id }, { enabled: open })
  const remove = useAction(() => api.del(`/comments/${comment.id}`), { refresh: [`/posts/${postId}`] })
  const like = useAction(
    () => (comment.my_reaction ? api.del(`/reactions/comment/${comment.id}`) : api.put(`/reactions/comment/${comment.id}`, { reaction: 'like' })),
    { refresh: [`/posts/${postId}/comments`] })

  const menu = () => (comment.is_mine
    ? Alert.alert(t('comment.delete'), undefined, [
      { text: t('common.cancel'), style: 'cancel' }, { text: t('common.delete'), style: 'destructive', onPress: () => remove.mutate() },
    ])
    : memberOnly(() => navigate(`/report/comment/${comment.id}`)))

  return (
    <div className={`comment${isReply ? ' comment-reply' : ''}`}>
      <Row className="top">
        <Press to={`/u/${comment.author.id}`} label={comment.author.display_name}><Avatar person={comment.author} size={34} /></Press>
        <div className="flex">
          <Txt kind="small">
            <span className="bold">{comment.author.display_name}</span>{'  '}<span className="muted">{ago(comment.created_at)}</span>
          </Txt>
          <Txt>{comment.body}</Txt>
          {comment.status === 'pending' && <Status value="pending" />}
        </div>
        <IconButton icon={comment.is_mine ? 'trash-2' : 'flag'} size={17} color="muted" label={t(comment.is_mine ? 'comment.delete' : 'report.title')} onClick={menu} />
      </Row>
      {comment.status === 'published' && (
        <Row className="comment-actions">
          <Press className="text-button" aria-pressed={Boolean(comment.my_reaction)} disabled={like.isPending} onClick={() => memberOnly(() => like.mutate())}>
            <Txt kind="small" color={comment.my_reaction ? 'accent' : 'muted'}>{t('reaction.like')} {comment.reaction_count > 0 ? comment.reaction_count : ''}</Txt>
          </Press>
          <Press className="text-button" onClick={() => memberOnly(() => onReply(comment))}><Txt kind="small" color="muted">{t('comment.reply')}</Txt></Press>
          {comment.reply_count > 0 && (
            <Press className="text-button" aria-expanded={open} onClick={() => setOpen(!open)}>
              <Txt kind="small" color="accent">{open ? t('comment.hide') : t('comment.show', { n: comment.reply_count })}</Txt>
            </Press>
          )}
        </Row>
      )}
      {open && replies.items.map((item) => <Comment key={item.id} comment={item} postId={postId} onReply={onReply} isReply />)}
      {open && replies.hasNextPage && (
        <Button kind="secondary" title={t('common.more')} busy={replies.isFetchingNextPage} onClick={() => replies.fetchNextPage()} />
      )}
    </div>
  )
}

export function PostPage() {
  const { t } = useApp()
  const { id } = useParams()
  const memberOnly = useMemberOnly()
  const post = useGet(`/posts/${id}`)
  const comments = usePaged(`/posts/${id}/comments`, {}, { enabled: Boolean(post.data) })
  const [text, setText] = useState('')
  const [replyTo, setReplyTo] = useState(null)

  const send = useAction(() => api.post(`/posts/${id}/comments`, { body: text.trim(), ...(replyTo && { parent_id: replyTo.id }) }), {
    refresh: [`/posts/${id}`],
    onSuccess: (result) => {
      setText('')
      setReplyTo(null)
      if (result.status === 'pending') Alert.alert(t('post.inReview'))
    },
  })
  const canSend = text.trim() && !send.isPending

  if (post.isPending) return <Loading />
  if (post.error) return <Problem error={post.error} onRetry={post.refetch} />
  return (
    <div className="screen">
      <PagedList result={comments} gap={false} empty={t('comment.empty')} header={<PostCard post={post.data} detail />}
        renderItem={(comment) => <Comment comment={comment} postId={id} onReply={setReplyTo} />} />
      {post.data.status === 'published' && (
        <form className="composer" onSubmit={(e) => { e.preventDefault(); if (canSend) memberOnly(() => send.mutate()) }}>
          {replyTo && (
            <Row>
              <Txt kind="small" color="muted" className="flex">{t('comment.replying', { name: replyTo.author.display_name })}</Txt>
              <IconButton icon="x" size={18} label={t('common.cancel')} onClick={() => setReplyTo(null)} />
            </Row>
          )}
          <Row>
            <textarea className="comment-input" rows={1} value={text} onChange={(e) => setText(e.target.value)} placeholder={t('comment.write')} aria-label={t('comment.write')} maxLength={1000} />
            <IconButton type="submit" icon="send" color={canSend ? 'accent' : 'muted'} label={t('comment.send')} />
          </Row>
        </form>
      )}
    </div>
  )
}

function CreatePost({ club, startMovie }) {
  const { t, pick } = useApp()
  const goBack = useGoBack()
  const errorText = useErrorText()
  const [body, setBody] = useState('')
  const [link, setLink] = useState('')
  const [movie, setMovie] = useState(startMovie ?? '')
  const [announcement, setAnnouncement] = useState(false)
  const [files, setFiles] = useState([]) // { key, uri, kind, id, error }
  const movies = useGet('/movies?limit=20').data?.items ?? []
  const uploading = files.some((f) => !f.id && !f.error)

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
        update({ id: media.id })
      } catch (error) {
        update({ error })
      }
    }
  }
  function removeFile(file) {
    URL.revokeObjectURL(file.uri)
    setFiles((all) => all.filter((f) => f.key !== file.key))
  }

  const publish = useAction(() => api.post('/posts', {
    body: body.trim(),
    media_ids: files.filter((f) => f.id).map((f) => f.id),
    ...(link.trim() && { link_url: link.trim() }),
    ...(movie && { movie_id: movie }),
    ...(club && { club_id: club.id, is_announcement: announcement }),
  }), {
    refresh: ['/posts', '/profiles', '/points'],
    onSuccess: (post) => {
      goBack()
      if (post.status === 'pending') Alert.alert(t('post.inReview'))
    },
  })
  const failed = files.find((f) => f.error)
  const ready = body.trim() || link.trim() || files.some((f) => f.id)
  const canAnnounce = club?.membership?.role === 'admin' && club.membership.permissions.includes('publish')

  return (
    <Page>
      {club && <Txt color="accent">{t('post.inClub', { club: club.name })}</Txt>}
      <Field value={body} onChange={setBody} placeholder={t('post.placeholder')} multiline maxLength={3000} autoFocus />
      {files.length > 0 && (
        <div className="files">
          {files.map((file) => (
            <div key={file.key} className="file">
              {file.kind === 'photo' ? <img src={file.uri} alt="" className="file-thumb" /> : <div className="file-thumb" />}
              <Txt kind="small" color={file.error ? 'bad' : 'muted'}>{t(file.error ? 'post.uploadFailed' : file.id ? 'post.uploaded' : 'post.uploading')}</Txt>
              <IconButton icon="x" size={18} label={t('common.remove')} onClick={() => removeFile(file)} />
            </div>
          ))}
        </div>
      )}
      {failed && <Notice bad>{errorText(failed.error)}</Notice>}
      <Row className="wrap">
        <FileButton kind="secondary" icon="image" title={t('post.addPhotos')} accept="image/jpeg,image/png,image/webp" multiple
          disabled={uploading || files.length >= 6 || files.some((f) => f.kind === 'video')} onFiles={addFiles} />
        <FileButton kind="secondary" icon="circle-play" title={t('post.addVideo')} accept="video/mp4" disabled={uploading || files.length > 0} onFiles={addFiles} />
      </Row>
      <Field label={t('post.link')} value={link} onChange={setLink} placeholder="https://" type="url" autoCapitalize="none" hint={t('common.optional')} />
      {movies.length > 0 && <Choices optional label={t('post.movie')} options={movies.map((m) => ({ id: m.id, name: pick(m, 'title') }))} value={movie} onChange={setMovie} />}
      {canAnnounce && <Toggle label={t('club.makeAnnouncement')} hint={t('club.makeAnnouncementHint')} value={announcement} onChange={setAnnouncement} />}
      <Button title={t('post.publish')} busy={publish.isPending} disabled={!ready || uploading} onClick={() => publish.mutate()} />
    </Page>
  )
}

export function CreatePostPage() {
  const [params] = useSearchParams()
  const clubId = params.get('club')
  const club = useGet(`/fan-clubs/${clubId}`, { enabled: Boolean(clubId) })
  if (clubId && club.isPending) return <Loading />
  if (clubId && club.error) return <Problem error={club.error} onRetry={club.refetch} />
  return <CreatePost club={clubId ? club.data : null} startMovie={params.get('movie')} />
}

const REPORT_REASONS = ['spam', 'harassment', 'hate', 'nudity', 'violence', 'impersonation', 'scam', 'copyright', 'other']

export function ReportPage() {
  const { t } = useApp()
  const goBack = useGoBack()
  const { type, id } = useParams()
  const [category, setCategory] = useState('')
  const [details, setDetails] = useState('')
  const send = useAction(() => api.post('/reports', { target_type: type, target_id: id, category, details: details.trim() }), {
    onSuccess: () => {
      goBack()
      Alert.alert(t('report.thanks'), t('report.thanksHint'))
    },
  })
  return (
    <Page>
      <Choices label={t('report.why')} options={REPORT_REASONS.map((key) => ({ id: key, name: t(`report.${key}`) }))} value={category} onChange={setCategory} />
      <Field label={t('report.details')} value={details} onChange={setDetails} multiline maxLength={1000} hint={t('common.optional')} />
      <Button title={t('report.send')} busy={send.isPending} disabled={!category} onClick={() => send.mutate()} />
    </Page>
  )
}
