import { useIsFocused, useNavigation } from '@react-navigation/native';
import React, {
  memo,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import {
  AccessibilityInfo,
  Animated,
  Image,
  Modal,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import Video from 'react-native-video';
import { useApp } from '../context/AppContext';
import { useAction, useFormat, useMemberOnly, useUpdatePost } from '../hooks';
import { Alert } from '../lib/alert';
import { api } from '../lib/api';
import { openLink } from '../lib/links';
import { colors } from '../theme';
import { FadeIn, Pop, PopIn, Pressy } from './motion';
import { Avatar, Icon, IconButton, Poster, Row, Status, Txt } from './ui';

// Matches module/user/components/PostCard.jsx on the website, so change both together.

// Only one video plays at a time across the whole app.
let playing = null;
const listeners = new Set();
const setPlaying = id => {
  playing = id;
  listeners.forEach(listener => listener());
};
const subscribe = listener => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export const REACTIONS = { like: '👍', love: '❤️', whistle: '😙', fire: '🔥' };
// Members-only reactions. They bounce, unless the phone asks for less motion.
export const ANIMATED = { blockbuster: '💥', clap: '👏', starstruck: '🤩' };
const EMOJI = { ...REACTIONS, ...ANIMATED };

export function AnimatedEmoji({ type, size = 26 }) {
  const scale = useRef(new Animated.Value(1)).current;
  const animated = type in ANIMATED;
  useEffect(() => {
    if (!animated) return undefined;
    let loop;
    let stopped = false;
    AccessibilityInfo.isReduceMotionEnabled().then(reduce => {
      if (reduce || stopped) return;
      loop = Animated.loop(
        Animated.sequence([
          Animated.timing(scale, {
            toValue: 1.3,
            duration: 260,
            useNativeDriver: true,
          }),
          Animated.spring(scale, {
            toValue: 1,
            friction: 3,
            useNativeDriver: true,
          }),
          Animated.delay(900),
        ]),
      );
      loop.start();
    });
    return () => {
      stopped = true;
      loop?.stop();
    };
  }, [animated, scale]);
  return (
    <Animated.Text
      style={[
        s.emoji,
        { fontSize: size, lineHeight: size * 1.3, transform: [{ scale }] },
      ]}
    >
      {EMOJI[type]}
    </Animated.Text>
  );
}

function PostVideo({ media }) {
  const { t } = useApp();
  const focused = useIsFocused();
  const active = useSyncExternalStore(subscribe, () => playing === media.id);
  const [failed, setFailed] = useState(false);
  if (failed) {
    return (
      <View style={[s.video, s.centered]}>
        <Txt>{t('post.videoError')}</Txt>
      </View>
    );
  }
  // Nothing downloads until the member taps play, which saves mobile data.
  if (!active) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('post.play')}
        onPress={() => setPlaying(media.id)}
        style={[s.video, s.centered]}
      >
        <View style={s.play}>
          <Icon name="play" size={34} color={colors.onAccent} />
        </View>
      </Pressable>
    );
  }
  return (
    <Video
      source={{ uri: media.url }}
      style={s.video}
      controls
      paused={!focused}
      resizeMode="contain"
      onEnd={() => setPlaying(null)}
      onError={() => setFailed(true)}
    />
  );
}

function Photos({ media }) {
  const { t } = useApp();
  const { width } = useWindowDimensions();
  const [open, setOpen] = useState(null);
  const size = media.length === 1 ? width - 32 : (width - 32) * 0.8;
  const first = media[0];
  // Very tall photos are cropped in the feed. Tap one to see all of it.
  const height = Math.min(
    size * 1.25,
    size * ((first.height || 3) / (first.width || 4)),
  );
  return (
    <>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        scrollEnabled={media.length > 1}
        contentContainerStyle={s.photos}
      >
        {media.map((photo, index) => (
          <Pressable
            key={photo.id}
            accessibilityRole="imagebutton"
            accessibilityLabel={t('post.photo', {
              n: index + 1,
              total: media.length,
            })}
            onPress={() => setOpen(photo)}
          >
            <Image
              source={{ uri: photo.url }}
              style={[s.photo, { width: size, height }]}
              resizeMethod="resize"
            />
          </Pressable>
        ))}
      </ScrollView>
      <Modal
        visible={Boolean(open)}
        transparent
        animationType="fade"
        onRequestClose={() => setOpen(null)}
      >
        <Pressable
          style={s.viewer}
          accessibilityRole="button"
          accessibilityLabel={t('common.close')}
          onPress={() => setOpen(null)}
        >
          {open && (
            <Image
              source={{ uri: open.url }}
              style={s.full}
              resizeMode="contain"
            />
          )}
        </Pressable>
      </Modal>
    </>
  );
}

function PostCard({ post, detail, club }) {
  const { t, pick, user } = useApp();
  const { ago } = useFormat();
  const navigation = useNavigation();
  const memberOnly = useMemberOnly();
  const updatePost = useUpdatePost();
  const [choosing, setChoosing] = useState(false);
  const { author } = post;
  const subscriber = Boolean(user?.subscription?.animated_reactions);

  const react = useAction(type =>
    type
      ? api.put(`/reactions/post/${post.id}`, { reaction: type })
      : api.del(`/reactions/post/${post.id}`),
  );
  const save = useAction(
    next =>
      next
        ? api.put(`/posts/${post.id}/save`)
        : api.del(`/posts/${post.id}/save`),
    { refresh: ['/posts/saved'] },
  );
  const remove = useAction(() => api.del(`/posts/${post.id}`), {
    refresh: ['/posts', '/profiles'],
    onSuccess: () => detail && navigation.goBack(),
  });
  const block = useAction(() => api.put(`/follows/blocked/${author.id}`), {
    refresh: ['/posts', '/profiles', '/fan-of-the-day', '/follows'],
    onSuccess: () => detail && navigation.goBack(),
  });

  // Reactions and saves show right away, and are undone if the server refuses them.
  function setReaction(type) {
    setChoosing(false);
    if (type in ANIMATED && !subscriber) {
      Alert.alert(t('reaction.membersOnly'), t('reaction.membersOnlyHint'), [
        { text: t('common.close'), style: 'cancel' },
        {
          text: t('membership.see'),
          onPress: () => navigation.navigate('Membership'),
        },
      ]);
      return;
    }
    const before = {
      my_reaction: post.my_reaction,
      reaction_count: post.reaction_count,
    };
    const next = type === post.my_reaction ? null : type;
    updatePost(post.id, p => ({
      my_reaction: next,
      reaction_count:
        p.reaction_count + (next ? 1 : 0) - (p.my_reaction ? 1 : 0),
    }));
    react.mutate(next, { onError: () => updatePost(post.id, () => before) });
  }
  function toggleSave() {
    const { saved } = post;
    updatePost(post.id, () => ({ saved: !saved }));
    save.mutate(!saved, {
      onError: () => updatePost(post.id, () => ({ saved })),
    });
  }

  function openMenu() {
    const cancel = { text: t('common.cancel'), style: 'cancel' };
    if (post.is_mine) {
      Alert.alert(t('post.delete'), t('post.deleteHint'), [
        cancel,
        {
          text: t('common.delete'),
          style: 'destructive',
          onPress: () => remove.mutate(),
        },
      ]);
      return;
    }
    const report = {
      text: t('report.title'),
      onPress: () =>
        memberOnly(() =>
          navigation.navigate('Report', { type: 'post', id: post.id }),
        ),
    };
    const confirmBlock = () =>
      Alert.alert(t('profile.block'), t('profile.blockHint'), [
        cancel,
        {
          text: t('profile.block'),
          style: 'destructive',
          onPress: () => block.mutate(),
        },
      ]);
    const buttons = [
      cancel,
      { text: t('profile.block'), onPress: () => memberOnly(confirmBlock) },
      report,
    ];
    const isClubAdmin =
      club?.membership?.role === 'admin' &&
      club.membership.permissions.includes('content');
    const canHide = post.club && (isClubAdmin || club?.viewer?.can_hide);
    if (canHide) {
      const hide = () =>
        navigation.navigate('HidePost', {
          clubId: post.club.id,
          postId: post.id,
          super: !isClubAdmin,
        });
      Alert.alert(t('post.options'), undefined, [
        cancel,
        {
          text: t('common.more'),
          onPress: () => Alert.alert(t('post.options'), undefined, buttons),
        },
        { text: t('club.hidePost'), onPress: hide },
      ]);
    } else {
      Alert.alert(t('post.options'), undefined, buttons);
    }
  }

  const share = () =>
    Share.share({
      message: [post.body, post.link_url, 'ALLU BABA']
        .filter(Boolean)
        .join('\n\n'),
    }).catch(() => {});
  const openPost = () => navigation.navigate('Post', { id: post.id });
  const favourite = author.favourite && pick(author.favourite, 'name');
  const about = [author.city, favourite].filter(Boolean).join(' · ');
  const reactions = Object.keys(EMOJI);

  return (
    <View style={s.card}>
      <Row style={s.header}>
        <Pressable
          accessibilityRole="button"
          style={s.author}
          onPress={() => navigation.navigate('Profile', { id: author.id })}
        >
          <Avatar person={author} size={44} />
          <View style={s.flex}>
            <Txt kind="label" color={colors.cream} numberOfLines={1}>
              {author.display_name}
            </Txt>
            <Txt kind="small" color={colors.muted} numberOfLines={1}>
              @{author.username} · {ago(post.created_at)}
            </Txt>
            {about ? (
              <Txt kind="small" color={colors.accent} numberOfLines={1}>
                {about}
              </Txt>
            ) : null}
          </View>
        </Pressable>
        <IconButton
          icon="ellipsis-vertical"
          label={t('post.options')}
          onPress={openMenu}
          color={colors.muted}
        />
      </Row>

      {(post.is_announcement ||
        post.status === 'pending' ||
        (post.club && !club)) && (
        <Row style={s.meta}>
          {post.is_announcement && (
            <Row style={s.tag}>
              <Icon name="megaphone" size={15} color={colors.onAccent} />
              <Txt kind="small" color={colors.onAccent} style={s.strong}>
                {t('club.announcement')}
              </Txt>
            </Row>
          )}
          {post.club && !club && (
            <Txt
              kind="small"
              color={colors.accent}
              accessibilityRole="link"
              onPress={() => navigation.navigate('Club', { id: post.club.id })}
            >
              {post.club.name}
            </Txt>
          )}
          {post.status === 'pending' && <Status value="pending" />}
        </Row>
      )}

      {post.body ? (
        <Pressable disabled={detail} onPress={openPost} style={s.body}>
          <Txt
            style={s.bodyText}
            numberOfLines={detail ? undefined : 8}
            selectable={detail}
          >
            {post.body}
          </Txt>
        </Pressable>
      ) : null}
      {post.link_url && (
        <Pressable
          accessibilityRole="link"
          style={s.link}
          onPress={() => openLink(post.link_url, t('error.link'))}
        >
          <Icon name="link" size={18} color={colors.accent} />
          <Txt
            kind="small"
            color={colors.accent}
            numberOfLines={1}
            style={s.flex}
          >
            {post.link_url.replace('https://', '')}
          </Txt>
          <Icon name="external-link" size={16} color={colors.accent} />
        </Pressable>
      )}
      {post.kind === 'video' && post.media[0] && (
        <PostVideo media={post.media[0]} />
      )}
      {post.kind === 'photo' && post.media.length > 0 && (
        <Photos media={post.media} />
      )}
      {post.movie && (
        <Pressy
          accessibilityRole="button"
          scaleTo={0.97}
          style={s.movie}
          onPress={() => navigation.navigate('Movie', { id: post.movie.id })}
        >
          <Poster
            url={post.movie.poster_url}
            title={pick(post.movie, 'title')}
            seed={post.movie.id}
            width={40}
          />
          <Txt kind="heading" numberOfLines={1} style={s.flex}>
            {pick(post.movie, 'title')}
          </Txt>
          <Icon name="chevron-right" size={18} color={colors.muted} />
        </Pressy>
      )}

      {choosing && (
        <PopIn from={0.7} style={s.reactions}>
          {reactions.map((key, index) => (
            <FadeIn key={key} index={index} distance={10}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t(`reaction.${key}`)}
                accessibilityState={{ selected: post.my_reaction === key }}
                onPress={() => setReaction(key)}
                style={[s.reaction, post.my_reaction === key && s.chosen]}
              >
                <AnimatedEmoji type={key} size={24} />
                {key in ANIMATED && !subscriber && (
                  <View style={s.lock}>
                    <Icon name="lock" size={10} color={colors.onAccent} />
                  </View>
                )}
              </Pressable>
            </FadeIn>
          ))}
        </PopIn>
      )}
      <Row style={s.actions}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('post.react', { n: post.reaction_count })}
          accessibilityState={{ expanded: choosing }}
          style={s.action}
          onPress={() => memberOnly(() => setChoosing(!choosing))}
        >
          <Pop trigger={post.my_reaction}>
            {post.my_reaction ? (
              <AnimatedEmoji type={post.my_reaction} size={20} />
            ) : (
              <Icon name="heart" size={22} color={colors.muted} />
            )}
          </Pop>
          <Txt kind="small" color={colors.muted}>
            {post.reaction_count}
          </Txt>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('post.comments', { n: post.comment_count })}
          style={s.action}
          disabled={detail}
          onPress={openPost}
        >
          <Icon name="message-circle" size={22} color={colors.muted} />
          <Txt kind="small" color={colors.muted}>
            {post.comment_count}
          </Txt>
        </Pressable>
        <View style={s.flex} />
        {/* Sharing would copy the text outside the app, so posts in clubs can't be shared. */}
        {!post.club && (
          <IconButton
            icon="share-2"
            size={21}
            color={colors.muted}
            label={t('common.share')}
            onPress={share}
          />
        )}
        <Pop trigger={post.saved}>
          <IconButton
            icon="bookmark"
            size={21}
            color={post.saved ? colors.accent : colors.muted}
            label={t(post.saved ? 'post.unsave' : 'post.save')}
            onPress={() => memberOnly(toggleSave)}
          />
        </Pop>
      </Row>
    </View>
  );
}

export default memo(PostCard);

const s = StyleSheet.create({
  flex: { flex: 1 },
  strong: { fontWeight: '700' },
  centered: { alignItems: 'center', justifyContent: 'center' },
  card: {
    backgroundColor: colors.page,
    paddingTop: 12,
    paddingBottom: 4,
    borderBottomWidth: 1,
    borderBottomColor: colors.line,
  },
  header: { paddingLeft: 16, gap: 0 },
  author: {
    flex: 1,
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  meta: { flexWrap: 'wrap', paddingHorizontal: 16, paddingTop: 8 },
  tag: {
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 2,
    borderRadius: 8,
    backgroundColor: colors.accent,
  },
  body: { paddingHorizontal: 16, paddingVertical: 10 },
  bodyText: { fontSize: 17, lineHeight: 26 },
  link: {
    minHeight: 48,
    marginHorizontal: 16,
    marginBottom: 10,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderRadius: 12,
    backgroundColor: colors.accentSoft,
  },
  photos: { gap: 8, paddingHorizontal: 16, paddingBottom: 10 },
  photo: { backgroundColor: colors.raised, borderRadius: 12 },
  viewer: { flex: 1, backgroundColor: '#000' },
  full: { flex: 1 },
  video: {
    width: '100%',
    aspectRatio: 16 / 10,
    backgroundColor: colors.raised,
    marginBottom: 10,
  },
  play: {
    width: 68,
    height: 68,
    borderRadius: 34,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  movie: {
    marginHorizontal: 16,
    marginBottom: 6,
    padding: 8,
    paddingRight: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderRadius: 12,
    backgroundColor: colors.surface,
  },
  emoji: { textAlign: 'center' },
  reactions: {
    flexDirection: 'row',
    alignItems: 'center',
    marginHorizontal: 12,
    marginTop: 6,
    padding: 4,
    gap: 2,
    flexWrap: 'wrap',
    alignSelf: 'flex-start',
    borderRadius: 28,
    backgroundColor: colors.surface,
  },
  reaction: {
    width: 46,
    height: 46,
    borderRadius: 23,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chosen: { backgroundColor: colors.raised },
  lock: {
    position: 'absolute',
    right: 2,
    bottom: 4,
    width: 16,
    height: 16,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.accent,
  },
  actions: { paddingLeft: 8, gap: 4 },
  action: {
    minWidth: 64,
    minHeight: 48,
    paddingHorizontal: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
});
