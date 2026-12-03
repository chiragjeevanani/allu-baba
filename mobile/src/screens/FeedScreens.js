import { useNavigation, useRoute } from '@react-navigation/native';
import React, { useCallback, useEffect, useState } from 'react';
import {
  KeyboardAvoidingView,
  Pressable,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import PagedList from '../components/PagedList';
import PostCard from '../components/PostCard';
import { Verified } from '../components/brand';
import {
  Avatar,
  Button,
  Choices,
  Field,
  IconButton,
  Loading,
  Page,
  Problem,
  Row,
  Status,
  Txt,
} from '../components/ui';
import { useApp } from '../context/AppContext';
import {
  useAction,
  useFormat,
  useGet,
  useMemberOnly,
  usePaged,
} from '../hooks';
import { Alert } from '../lib/alert';
import { api } from '../lib/api';
import { colors } from '../theme';

const renderPost = ({ item }) => <PostCard post={item} />;

export { HomeScreen } from './HomeScreen';

export function SavedScreen() {
  const { t } = useApp();
  return (
    <PagedList
      result={usePaged('/posts/saved')}
      gap={false}
      renderItem={renderPost}
      empty={t('post.noSaved')}
    />
  );
}

/** Returns the value once typing has paused, so each letter doesn't send a request. */
export function useDelayed(value, ms = 400) {
  const [delayed, setDelayed] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDelayed(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return delayed;
}

export function PersonRow({ person, children }) {
  const navigation = useNavigation();
  return (
    <Row style={s.person}>
      <Pressable
        accessibilityRole="button"
        style={s.personMain}
        onPress={() => navigation.navigate('Profile', { id: person.id })}
      >
        <Avatar person={person} />
        <View style={s.flex}>
          <Txt kind="label" numberOfLines={1}>
            {person.display_name}
          </Txt>
          <Txt kind="small" color={colors.muted} numberOfLines={1}>
            @{person.username}
            {person.city ? ` · ${person.city}` : ''}
          </Txt>
        </View>
      </Pressable>
      {children}
    </Row>
  );
}

export function SearchScreen() {
  const { t } = useApp();
  const { params } = useRoute();
  const [text, setText] = useState(params?.tag ? `#${params.tag}` : '');
  const [kind, setKind] = useState('posts');
  const q = useDelayed(text.trim());
  const isTag = q.startsWith('#');
  const enabled = q.length >= 2;
  const posts = usePaged('/posts', isTag ? { tag: q.slice(1) } : { q }, {
    enabled: enabled && kind === 'posts',
  });
  const people = usePaged(
    '/profiles',
    { q: q.replace(/^[#@]/, '') },
    { enabled: enabled && kind === 'people' },
  );
  return (
    <View style={s.screen}>
      <View style={s.search}>
        <Field
          placeholder={t('search.hint')}
          value={text}
          onChangeText={setText}
          autoFocus={!params?.tag}
          returnKeyType="search"
          maxLength={50}
        />
        <Choices
          options={['posts', 'people'].map(id => ({
            id,
            name: t(`search.${id}`),
          }))}
          value={kind}
          onChange={setKind}
        />
      </View>
      {!enabled ? (
        <Txt color={colors.muted} style={s.padded}>
          {t('search.start')}
        </Txt>
      ) : kind === 'posts' ? (
        <PagedList
          result={posts}
          gap={false}
          renderItem={renderPost}
          empty={t('search.none')}
        />
      ) : (
        <PagedList
          result={people}
          gap={false}
          empty={t('search.none')}
          renderItem={({ item }) => <PersonRow person={item} />}
        />
      )}
    </View>
  );
}

function Comment({ comment, postId, onReply, isReply }) {
  const { t } = useApp();
  const { ago } = useFormat();
  const navigation = useNavigation();
  const memberOnly = useMemberOnly();
  const [open, setOpen] = useState(false);
  const replies = usePaged(
    `/posts/${postId}/comments`,
    { parent_id: comment.id },
    { enabled: open },
  );
  const refresh = [`/posts/${postId}`];
  const remove = useAction(() => api.del(`/comments/${comment.id}`), {
    refresh,
  });
  const like = useAction(
    () =>
      comment.my_reaction
        ? api.del(`/reactions/comment/${comment.id}`)
        : api.put(`/reactions/comment/${comment.id}`, { reaction: 'like' }),
    { refresh: [`/posts/${postId}/comments`] },
  );

  const menu = () =>
    comment.is_mine
      ? Alert.alert(t('comment.delete'), undefined, [
          { text: t('common.cancel'), style: 'cancel' },
          {
            text: t('common.delete'),
            style: 'destructive',
            onPress: () => remove.mutate(),
          },
        ])
      : memberOnly(() =>
          navigation.navigate('Report', { type: 'comment', id: comment.id }),
        );

  return (
    <View style={[s.comment, isReply && s.reply]}>
      <Row style={s.top}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={comment.author.display_name}
          onPress={() =>
            navigation.navigate('Profile', { id: comment.author.id })
          }
        >
          <Avatar person={comment.author} size={34} />
        </Pressable>
        <View style={s.flex}>
          <Row style={s.commentHead}>
            <Txt kind="small" style={s.bold} numberOfLines={1}>
              {comment.author.display_name}
            </Txt>
            {comment.author.verified && <Verified size={14} label={t('post.verified')} />}
            <Txt kind="small" color={colors.muted}>
              {ago(comment.created_at)}
            </Txt>
          </Row>
          <Txt>{comment.body}</Txt>
          {comment.status === 'pending' && <Status value="pending" />}
        </View>
        <IconButton
          icon={comment.is_mine ? 'trash-2' : 'flag'}
          size={17}
          color={colors.muted}
          label={t(comment.is_mine ? 'comment.delete' : 'report.title')}
          onPress={menu}
        />
      </Row>
      {comment.status === 'published' && (
        <Row style={s.commentActions}>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ selected: Boolean(comment.my_reaction) }}
            disabled={like.isPending}
            style={s.textButton}
            onPress={() => memberOnly(() => like.mutate())}
          >
            <Txt
              kind="small"
              color={comment.my_reaction ? colors.accent : colors.muted}
            >
              {t('reaction.like')}{' '}
              {comment.reaction_count > 0 ? comment.reaction_count : ''}
            </Txt>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            style={s.textButton}
            onPress={() => memberOnly(() => onReply(comment))}
          >
            <Txt kind="small" color={colors.muted}>
              {t('comment.reply')}
            </Txt>
          </Pressable>
          {comment.reply_count > 0 && (
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ expanded: open }}
              style={s.textButton}
              onPress={() => setOpen(!open)}
            >
              <Txt kind="small" color={colors.accent}>
                {open
                  ? t('comment.hide')
                  : t('comment.show', { n: comment.reply_count })}
              </Txt>
            </Pressable>
          )}
        </Row>
      )}
      {open &&
        replies.items.map(item => (
          <Comment
            key={item.id}
            comment={item}
            postId={postId}
            onReply={onReply}
            isReply
          />
        ))}
      {open && replies.hasNextPage && (
        <Button
          kind="secondary"
          title={t('common.more')}
          busy={replies.isFetchingNextPage}
          onPress={() => replies.fetchNextPage()}
        />
      )}
    </View>
  );
}

export function PostScreen() {
  const { t } = useApp();
  const { id } = useRoute().params;
  const insets = useSafeAreaInsets();
  const memberOnly = useMemberOnly();
  const post = useGet(`/posts/${id}`);
  const comments = usePaged(
    `/posts/${id}/comments`,
    {},
    { enabled: Boolean(post.data) },
  );
  const [text, setText] = useState('');
  const [replyTo, setReplyTo] = useState(null);

  const send = useAction(
    () =>
      api.post(`/posts/${id}/comments`, {
        body: text.trim(),
        ...(replyTo && { parent_id: replyTo.id }),
      }),
    {
      refresh: [`/posts/${id}`],
      onSuccess: result => {
        setText('');
        setReplyTo(null);
        if (result.status === 'pending') Alert.alert(t('post.inReview'));
      },
    },
  );
  const renderComment = useCallback(
    ({ item }) => <Comment comment={item} postId={id} onReply={setReplyTo} />,
    [id],
  );

  if (post.isPending) return <Loading />;
  if (post.error) return <Problem error={post.error} onRetry={post.refetch} />;
  return (
    <KeyboardAvoidingView
      behavior="padding"
      keyboardVerticalOffset={insets.top + 56}
      style={s.screen}
    >
      <PagedList
        result={comments}
        gap={false}
        renderItem={renderComment}
        empty={t('comment.empty')}
        header={<PostCard post={post.data} detail />}
      />
      {post.data.status === 'published' && (
        <View style={[s.composer, { paddingBottom: insets.bottom + 8 }]}>
          {replyTo && (
            <Row>
              <Txt kind="small" color={colors.muted} style={s.flex}>
                {t('comment.replying', { name: replyTo.author.display_name })}
              </Txt>
              <IconButton
                icon="x"
                size={18}
                label={t('common.cancel')}
                onPress={() => setReplyTo(null)}
              />
            </Row>
          )}
          <Row>
            <TextInput
              value={text}
              onChangeText={setText}
              placeholder={t('comment.write')}
              accessibilityLabel={t('comment.write')}
              placeholderTextColor={colors.muted}
              multiline
              maxLength={1000}
              style={s.commentInput}
            />
            <IconButton
              icon="send"
              color={
                text.trim() && !send.isPending ? colors.accent : colors.muted
              }
              label={t('comment.send')}
              onPress={() =>
                text.trim() &&
                !send.isPending &&
                memberOnly(() => send.mutate())
              }
            />
          </Row>
        </View>
      )}
    </KeyboardAvoidingView>
  );
}

export { CreatePostScreen } from './CreatePost';

const REPORT_REASONS = [
  'spam',
  'harassment',
  'hate',
  'nudity',
  'violence',
  'impersonation',
  'scam',
  'copyright',
  'other',
];

export function ReportScreen() {
  const { t } = useApp();
  const navigation = useNavigation();
  const { type, id } = useRoute().params;
  const [category, setCategory] = useState('');
  const [details, setDetails] = useState('');
  const send = useAction(
    () =>
      api.post('/reports', {
        target_type: type,
        target_id: id,
        category,
        details: details.trim(),
      }),
    {
      onSuccess: () => {
        navigation.goBack();
        Alert.alert(t('report.thanks'), t('report.thanksHint'));
      },
    },
  );
  return (
    <Page>
      <Choices
        label={t('report.why')}
        options={REPORT_REASONS.map(key => ({
          id: key,
          name: t(`report.${key}`),
        }))}
        value={category}
        onChange={setCategory}
      />
      <Field
        label={t('report.details')}
        value={details}
        onChangeText={setDetails}
        multiline
        maxLength={1000}
        hint={t('common.optional')}
      />
      <Button
        title={t('report.send')}
        busy={send.isPending}
        disabled={!category}
        onPress={() => send.mutate()}
      />
    </Page>
  );
}

const s = StyleSheet.create({
  flex: { flex: 1 },
  screen: { flex: 1, backgroundColor: colors.page },
  padded: { padding: 16 },
  wrap: { flexWrap: 'wrap' },
  top: { alignItems: 'flex-start' },
  bold: { fontWeight: '700', flexShrink: 1 },
  commentHead: { gap: 6, alignItems: 'center' },
  banner: {
    backgroundColor: colors.surface,
    margin: 16,
    marginBottom: 8,
    borderRadius: 14,
    overflow: 'hidden',
  },
  bannerImage: { width: '100%', aspectRatio: 2.5 },
  bannerText: { padding: 14 },
  search: { padding: 16, gap: 12, backgroundColor: colors.surface },
  person: {
    paddingLeft: 16,
    paddingRight: 8,
    backgroundColor: colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: colors.line,
  },
  personMain: {
    flex: 1,
    minHeight: 68,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  comment: { paddingLeft: 16, paddingTop: 10, backgroundColor: colors.surface },
  reply: { paddingLeft: 28 },
  commentActions: { paddingLeft: 44, gap: 4 },
  textButton: {
    minHeight: 44,
    minWidth: 48,
    paddingRight: 12,
    justifyContent: 'center',
  },
  composer: {
    paddingHorizontal: 12,
    paddingTop: 8,
    backgroundColor: colors.surface,
    borderTopWidth: 1,
    borderTopColor: colors.line,
  },
  commentInput: {
    flex: 1,
    minHeight: 48,
    maxHeight: 130,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 10,
    color: colors.ink,
    fontSize: 16,
  },
  files: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  file: { width: 96, alignItems: 'center' },
  thumb: { width: 96, height: 96, borderRadius: 8 },
  videoThumb: { backgroundColor: colors.raised },
});
