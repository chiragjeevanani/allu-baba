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
import { isInstagram, translateUrl, youtubeId, youtubeThumb } from '../lib/video';
import { colors, glow } from '../theme';
import { Pill, Verified } from './brand';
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

/** A poll: tap an answer to vote. Once you have voted, each answer shows its share of the votes. */
function Poll({ post }) {
  const { t } = useApp();
  const memberOnly = useMemberOnly();
  const updatePost = useUpdatePost();
  const vote = useAction(optionId => api.put(`/posts/${post.id}/vote`, { option_id: optionId }), {
    onSuccess: next => updatePost(post.id, () => ({ poll: next.poll })),
  });
  const { poll } = post;
  const voted = Boolean(poll.my_vote);
  return (
    <View style={s.poll}>
      {poll.question ? (
        <Txt kind="label" color={colors.cream}>
          {poll.question}
        </Txt>
      ) : null}
      {poll.options.map(option => {
        const share = poll.total ? Math.round((option.votes / poll.total) * 100) : 0;
        const mine = poll.my_vote === option.id;
        return (
          <Pressy
            key={option.id}
            accessibilityRole="radio"
            accessibilityState={{ selected: mine }}
            accessibilityLabel={voted ? `${option.text}, ${share}%` : option.text}
            disabled={vote.isPending || post.status !== 'published'}
            onPress={() => memberOnly(() => vote.mutate(option.id))}
            scaleTo={0.98}
            style={[s.pollOption, mine && s.pollMine]}
          >
            {voted && <View style={[s.pollBar, { width: `${share}%` }]} />}
            <Txt color={colors.cream} style={s.flex} numberOfLines={2}>
              {option.text}
            </Txt>
            {mine && <Icon name="circle-check" size={16} color={colors.accent} />}
            {voted && (
              <Txt kind="small" color={colors.cream} style={s.strong}>
                {share}%
              </Txt>
            )}
          </Pressy>
        );
      })}
      <Txt kind="small" color={colors.muted}>
        {t(poll.total === 1 ? 'poll.vote' : 'poll.votes', { n: poll.total })}
        {voted ? ` · ${t('poll.change')}` : ''}
      </Txt>
    </View>
  );
}

/** Up to five gold stars for a film review. */
export function Stars({ value, size = 16 }) {
  return (
    <Txt accessibilityLabel={`${value} / 5`} style={[s.stars, { fontSize: size, lineHeight: size * 1.25 }]}>
      <Txt style={{ fontSize: size }} color={colors.accent}>
        {'★'.repeat(value)}
      </Txt>
      <Txt style={{ fontSize: size }} color={colors.border}>
        {'★'.repeat(5 - value)}
      </Txt>
    </Txt>
  );
}

/** A YouTube link plays inside the app; an Instagram link shows as a card that opens Instagram. */
function LinkPreview({ url }) {
  const { t } = useApp();
  const navigation = useNavigation();
  const video = youtubeId(url);
  if (video) {
    return (
      <Pressy
        accessibilityRole="button"
        accessibilityLabel={t('player.play')}
        onPress={() => navigation.navigate('Player', { id: video })}
        scaleTo={0.98}
        style={s.videoLink}
      >
        <Image source={{ uri: youtubeThumb(video) }} style={StyleSheet.absoluteFill} resizeMode="cover" />
        <View style={s.videoPlay}>
          <Icon name="play" size={26} color="#fff" />
        </View>
        <View style={s.videoBrand}>
          <Txt kind="small" color="#fff" style={s.strong}>
            YouTube
          </Txt>
        </View>
      </Pressy>
    );
  }
  const insta = isInstagram(url);
  return (
    <Pressable accessibilityRole="link" style={[s.link, insta && s.instaLink]} onPress={() => openLink(url, t('error.link'))}>
      <Icon name={insta ? 'camera' : 'link'} size={18} color={insta ? '#fff' : colors.accent} />
      <Txt kind="small" color={insta ? '#fff' : colors.accent} numberOfLines={1} style={s.flex}>
        {insta ? t('post.instagram') : url.replace('https://', '')}
      </Txt>
      <Icon name="external-link" size={16} color={insta ? '#fff' : colors.accent} />
    </Pressable>
  );
}

function PostCard({ post, detail, club }) {
  const { t, pick, user, ready, language } = useApp();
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
      const confirmDelete = () =>
        Alert.alert(t('post.delete'), t('post.deleteHint'), [
          cancel,
          { text: t('common.delete'), style: 'destructive', onPress: () => remove.mutate() },
        ]);
      Alert.alert(t('post.options'), undefined, [
        cancel,
        { text: t('common.delete'), style: 'destructive', onPress: confirmDelete },
        { text: t('post.edit'), onPress: () => navigation.navigate('CreatePost', { edit: post }) },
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
    })
      .then(result => {
        if (result.action === Share.dismissedAction) return;
        api
          .post(`/posts/${post.id}/shares`)
          .then(({ share_count }) => updatePost(post.id, () => ({ share_count })))
          .catch(() => {});
      })
      .catch(() => {});
  const follow = useAction(() => api.put(`/follows/${author.id}`), {
    refresh: ['/profiles'],
    onSuccess: ({ status }) =>
      updatePost(post.id, p => ({ author: { ...p.author, follow_status: status } })),
  });
  const canFollow =
    ready && !post.is_mine && author.follow_status !== 'accepted';
  const openPost = () => navigation.navigate('Post', { id: post.id });
  const designation = author.designation && pick(author.designation, 'name');
  const reactions = Object.keys(EMOJI);
  const premiumReactions = (post.top_reactions ?? []).some(type => type in ANIMATED);

  return (
    <View style={[s.card, detail && s.cardDetail]}>
      <Row style={s.header}>
        <Pressable
          accessibilityRole="button"
          style={s.author}
          onPress={() => navigation.navigate('Profile', { id: author.id })}
        >
          <View style={s.avatarRing}>
            <Avatar person={author} size={46} />
          </View>
          <View style={s.flex}>
            <Row style={s.nameRow}>
              <Txt kind="label" color={colors.cream} numberOfLines={1} style={s.shrink}>
                {author.display_name}
              </Txt>
              {author.verified && <Verified size={16} label={t('post.verified')} />}
            </Row>
            <Txt kind="small" color={colors.muted} numberOfLines={1}>
              @{author.username} · {ago(post.created_at)}
              {post.edited_at ? ` · ${t('post.edited')}` : ''}
            </Txt>
            {designation ? (
              <Txt kind="small" color={colors.accent} numberOfLines={1}>
                {designation}
              </Txt>
            ) : null}
          </View>
        </Pressable>
        {canFollow && (
          <Pill
            title={t(author.follow_status === 'pending' ? 'home.requested' : 'post.follow')}
            busy={follow.isPending}
            onPress={() => author.follow_status !== 'pending' && memberOnly(() => follow.mutate())}
          />
        )}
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

      {post.kind === 'review' && post.rating ? (
        <Row style={s.review}>
          <Icon name="clapperboard" size={16} color={colors.accent} />
          <Txt kind="small" color={colors.accent} style={s.strong}>
            {t('post.review')}
          </Txt>
          <Stars value={post.rating} />
        </Row>
      ) : null}
      {post.body ? (
        <Pressable disabled={detail} onPress={openPost} style={s.body}>
          <Txt
            style={s.bodyText}
            numberOfLines={detail ? undefined : 8}
            selectable={detail}
          >
            {highlight(post.body, tag => navigation.navigate('Search', { tag }))}
          </Txt>
          {/* Posts in another language can be read in the member's own, with Google Translate (free). */}
          {post.language && post.language !== language ? (
            <Txt
              kind="small"
              color={colors.accent}
              accessibilityRole="link"
              onPress={() => openLink(translateUrl(post.body, language), t('error.link'))}
              style={s.translate}
            >
              {t('post.translate')}
            </Txt>
          ) : null}
        </Pressable>
      ) : null}
      {post.poll && <Poll post={post} />}
      {post.link_url && <LinkPreview url={post.link_url} />}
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
              <Icon name="heart" size={22} color={colors.heart} />
            )}
          </Pop>
          <Txt kind="small" color={colors.cream} style={s.strong}>
            {compact(post.reaction_count)}
          </Txt>
          {premiumReactions && <Icon name="crown" size={14} color={colors.accent} />}
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('post.comments', { n: post.comment_count })}
          style={s.action}
          disabled={detail}
          onPress={openPost}
        >
          <Icon name="message-circle" size={21} color={colors.ink} />
          <Txt kind="small" color={colors.cream}>
            {compact(post.comment_count)}
          </Txt>
        </Pressable>
        {/* Sharing would copy the text outside the app, so posts in clubs can't be shared. */}
        {!post.club && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${t('common.share')}, ${t('post.shares', { n: post.share_count ?? 0 })}`}
            style={s.action}
            onPress={share}
          >
            <Icon name="forward" size={21} color={colors.ink} />
            <Txt kind="small" color={colors.cream}>
              {compact(post.share_count ?? 0)}
            </Txt>
          </Pressable>
        )}
        <Pop trigger={post.saved}>
          <IconButton
            icon="bookmark"
            size={21}
            color={post.saved ? colors.accent : colors.ink}
            label={t(post.saved ? 'post.unsave' : 'post.save')}
            onPress={() => memberOnly(toggleSave)}
          />
        </Pop>
        <View style={s.flex} />
        {post.top_reactions?.length > 0 && (
          <View style={s.summary} accessible accessibilityLabel={t('post.react', { n: post.reaction_count })}>
            {post.top_reactions.map(type => (
              <Txt key={type} style={s.summaryEmoji}>
                {EMOJI[type]}
              </Txt>
            ))}
            <Txt kind="small" color={colors.cream} style={s.strong}>
              +{compact(post.reaction_count)}
            </Txt>
          </View>
        )}
      </Row>
    </View>
  );
}

/** 1200 becomes 1.2K, as in the client's designs. */
export function compact(n = 0) {
  if (n < 1000) return String(n);
  if (n < 1000000) return `${(n / 1000).toFixed(n < 10000 ? 1 : 0).replace(/\.0$/, '')}K`;
  return `${(n / 1000000).toFixed(1).replace(/\.0$/, '')}M`;
}

/** Shows hashtags and @names in gold. Tapping a hashtag opens its posts. */
function highlight(text, onTag) {
  return text.split(/([#@][\p{L}\p{M}\p{N}_.]+)/u).map((part, i) =>
    /^[#@]/.test(part) && part.length > 1 ? (
      <Txt
        key={i}
        color={colors.accent}
        style={s.bodyText}
        onPress={part[0] === '#' ? () => onTag(part.slice(1).toLowerCase()) : undefined}
      >
        {part}
      </Txt>
    ) : (
      part
    ),
  );
}

export default memo(PostCard);

const s = StyleSheet.create({
  flex: { flex: 1 },
  strong: { fontWeight: '700' },
  centered: { alignItems: 'center', justifyContent: 'center' },
  shrink: { flexShrink: 1 },
  card: {
    marginHorizontal: 12,
    marginBottom: 14,
    paddingTop: 12,
    paddingBottom: 4,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    boxShadow: glow.soft,
  },
  cardDetail: {
    marginHorizontal: 0,
    borderRadius: 0,
    borderWidth: 0,
    borderBottomWidth: 1,
    backgroundColor: colors.page,
    boxShadow: 'none',
  },
  header: { paddingLeft: 12, gap: 2 },
  avatarRing: { borderRadius: 26, borderWidth: 1.5, borderColor: colors.accent },
  nameRow: { gap: 6 },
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
  translate: { marginTop: 6, fontWeight: '700' },
  stars: { letterSpacing: 2 },
  review: { alignItems: 'center', gap: 6, paddingHorizontal: 16, paddingTop: 8 },
  poll: { marginHorizontal: 16, marginBottom: 10, gap: 8 },
  pollOption: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    overflow: 'hidden',
  },
  pollMine: { borderColor: colors.accent },
  pollBar: { position: 'absolute', left: 0, top: 0, bottom: 0, backgroundColor: colors.accentSoft },
  videoLink: {
    marginHorizontal: 12,
    marginBottom: 10,
    aspectRatio: 16 / 9,
    borderRadius: 14,
    overflow: 'hidden',
    backgroundColor: '#000',
    alignItems: 'center',
    justifyContent: 'center',
  },
  videoPlay: {
    width: 62,
    height: 44,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#FF0000',
  },
  videoBrand: {
    position: 'absolute',
    left: 10,
    bottom: 8,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 8,
    backgroundColor: 'rgba(0, 0, 0, 0.6)',
  },
  instaLink: { backgroundColor: '#D62976' },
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
  photos: { gap: 8, paddingHorizontal: 12, paddingBottom: 10 },
  photo: { backgroundColor: colors.raised, borderRadius: 14 },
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
  actions: { paddingLeft: 6, paddingRight: 10, gap: 0 },
  action: {
    minHeight: 48,
    paddingHorizontal: 7,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  summary: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.raised,
  },
  summaryEmoji: { fontSize: 14, lineHeight: 19 },
});
