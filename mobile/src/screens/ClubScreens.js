import { useNavigation, useRoute } from '@react-navigation/native';
import React, { useCallback, useState } from 'react';
import { Image, StyleSheet, useWindowDimensions, View } from 'react-native';
import { launchImageLibrary } from 'react-native-image-picker';
import PagedList from '../components/PagedList';
import PostCard from '../components/PostCard';
import { Pressy } from '../components/motion';
import {
  Art,
  Button,
  Choices,
  Empty,
  Field,
  Icon,
  Loading,
  Notice,
  Page,
  Problem,
  Row,
  Status,
  Txt,
} from '../components/ui';
import { useApp } from '../context/AppContext';
import { useAction, useGet, useMemberOnly, usePaged, usePlanOnly } from '../hooks';
import { Alert } from '../lib/alert';
import { api } from '../lib/api';
import { colors } from '../theme';
import { PersonRow, useDelayed } from './FeedScreens';

function Members({ club }) {
  const { t } = useApp();
  return (
    <Row style={s.members}>
      {club.visibility === 'private' && (
        <Icon name="lock" size={14} color={colors.muted} />
      )}
      {club.is_official && (
        <Icon name="badge-check" size={15} color={colors.accent} />
      )}
      <Txt kind="small" color={colors.muted}>
        {t('club.members', { n: club.member_count })}
      </Txt>
      {club.status !== 'approved' && <Status value={club.status} />}
    </Row>
  );
}

/** The first club in the list, as a large poster. */
function FeaturedClub({ club }) {
  const navigation = useNavigation();
  return (
    <Pressy
      accessibilityRole="button"
      accessibilityLabel={club.name}
      onPress={() => navigation.navigate('Club', { id: club.id })}
      style={s.featured}
    >
      <Art
        url={club.cover_url}
        title={club.name}
        seed={club.id}
        bare
        fade
        drift
        style={s.featuredArt}
      >
        <View style={s.overlay}>
          <Txt kind="display" numberOfLines={3}>
            {club.name}
          </Txt>
          <Txt numberOfLines={2}>{club.description}</Txt>
          <Members club={club} />
        </View>
      </Art>
    </Pressy>
  );
}

function ClubCard({ club, width }) {
  const navigation = useNavigation();
  return (
    <Pressy
      accessibilityRole="button"
      accessibilityLabel={club.name}
      onPress={() => navigation.navigate('Club', { id: club.id })}
      style={{ width }}
    >
      <Art
        url={club.cover_url}
        title={club.name}
        seed={club.id}
        bare
        fade
        style={[s.cardArt, { height: width * 1.5 }]}
      >
        <View style={s.cardText}>
          <Txt kind="heading" numberOfLines={3}>
            {club.name}
          </Txt>
          <Members club={club} />
        </View>
      </Art>
    </Pressy>
  );
}

export function ClubsScreen() {
  const { t, ready } = useApp();
  const navigation = useNavigation();
  const planOnly = usePlanOnly('club_creation_requires_subscription');
  const { width } = useWindowDimensions();
  const [text, setText] = useState('');
  const [filter, setFilter] = useState('');
  const q = useDelayed(text.trim());
  const params =
    filter === 'mine' ? { q, mine: 'true' } : { q, category: filter };
  const filters = [...(ready ? ['mine'] : []), 'celebrity', 'film', 'topic'];
  const result = usePaged('/fan-clubs', params);
  const [featured, ...rest] = result.items;
  const cardWidth = (width - 32 - 12) / 2;
  return (
    <PagedList
      result={{ ...result, items: rest }}
      numColumns={2}
      columnWrapperStyle={s.gridRow}
      empty={featured ? null : t('club.empty')}
      renderItem={({ item }) => <ClubCard club={item} width={cardWidth} />}
      header={
        <View>
          <View style={s.tools}>
            <Field
              placeholder={t('club.search')}
              value={text}
              onChangeText={setText}
              maxLength={80}
            />
            <Button
              kind="secondary"
              icon="plus"
              title={t('club.create')}
              onPress={() =>
                planOnly(() => navigation.navigate('CreateClub'))
              }
            />
          </View>
          <Choices
            scroll
            optional
            options={filters.map(id => ({ id, name: t(`club.${id}`) }))}
            value={filter}
            onChange={setFilter}
          />
          {featured && <FeaturedClub club={featured} />}
          {rest.length > 0 && (
            <Txt kind="title" accessibilityRole="header" style={s.more}>
              {t('club.more')}
            </Txt>
          )}
        </View>
      }
    />
  );
}

function ClubHeader({ club }) {
  const { t } = useApp();
  const navigation = useNavigation();
  const memberOnly = useMemberOnly();
  const { membership } = club;
  const isMember = membership?.status === 'active';
  const isAdmin = isMember && membership.role === 'admin';
  const refresh = ['/fan-clubs', '/posts', '/profiles'];
  const join = useAction(() => api.put(`/fan-clubs/${club.id}/membership`), {
    refresh,
  });
  const leave = useAction(() => api.del(`/fan-clubs/${club.id}/membership`), {
    refresh,
  });
  const confirmLeave = () =>
    Alert.alert(
      t('club.leave'),
      t(isAdmin ? 'club.leaveAdmin' : 'club.leaveHint'),
      [
        { text: t('common.cancel'), style: 'cancel' },
        {
          text: t('club.leave'),
          style: 'destructive',
          onPress: () => leave.mutate(),
        },
      ],
    );

  return (
    <View style={s.header}>
      <Art
        url={club.cover_url}
        title={club.name}
        seed={club.id}
        bare
        fade
        drift
        style={s.cover}
      >
        <View style={s.overlay}>
          <Txt kind="display" accessibilityRole="header" numberOfLines={3}>
            {club.name}
          </Txt>
          <Row>
            <Icon
              name={club.visibility === 'private' ? 'lock' : 'globe'}
              size={16}
              color={colors.ink}
            />
            <Txt kind="small">
              {t(`club.${club.visibility}`)} ·{' '}
              {t('club.members', { n: club.member_count })}
            </Txt>
          </Row>
        </View>
      </Art>
      <View style={s.headerBody}>
        {club.is_official && (
          <Row>
            <Icon name="badge-check" size={18} color={colors.accent} />
            <Txt kind="label" color={colors.accent}>
              {t('club.official')}
            </Txt>
          </Row>
        )}
        {club.status !== 'approved' && (
          <View>
            <Status value={club.status} />
            {club.review_reason && (
              <Txt color={colors.muted}>{club.review_reason}</Txt>
            )}
          </View>
        )}
        <Txt>{club.description}</Txt>
        {club.rules ? (
          <View>
            <Txt kind="label">{t('club.rules')}</Txt>
            <Txt color={colors.muted}>{club.rules}</Txt>
          </View>
        ) : null}
        {club.status === 'approved' && (
          <>
            {!membership || membership.status === 'rejected' ? (
              <Button
                title={t(
                  club.visibility === 'private' ? 'club.ask' : 'club.join',
                )}
                busy={join.isPending}
                onPress={() => memberOnly(() => join.mutate())}
              />
            ) : null}
            {membership?.status === 'pending' && (
              <Button
                kind="secondary"
                title={t('club.cancelAsk')}
                busy={leave.isPending}
                onPress={() => leave.mutate()}
              />
            )}
            {membership?.status === 'banned' && (
              <Txt color={colors.bad}>{t('club.banned')}</Txt>
            )}
            {isMember && club.viewer?.can_post && (
              <Button
                icon="square-pen"
                title={t('club.post')}
                onPress={() => navigation.navigate('CreatePost', { club })}
              />
            )}
            {isMember && !club.viewer?.can_post && (
              <>
                <Notice>{t('club.postMembers')}</Notice>
                <Button
                  icon="crown"
                  title={t('membership.see')}
                  onPress={() => navigation.navigate('Membership')}
                />
              </>
            )}
            <Row style={s.wrap}>
              {isMember && (
                <Button
                  kind="secondary"
                  title={t('club.memberList')}
                  onPress={() => navigation.navigate('ClubMembers', { club })}
                />
              )}
              {isAdmin && membership.permissions.includes('content') && (
                <Button
                  kind="secondary"
                  title={t('club.hiddenPosts')}
                  onPress={() =>
                    navigation.navigate('HiddenPosts', { id: club.id })
                  }
                />
              )}
              {isMember && !isAdmin && (
                <Button
                  kind="secondary"
                  title={t('club.becomeAdmin')}
                  onPress={() =>
                    navigation.navigate('ClubAdminRequest', { id: club.id })
                  }
                />
              )}
              {isMember && (
                <Button
                  kind="secondary"
                  title={t('club.leave')}
                  busy={leave.isPending}
                  onPress={confirmLeave}
                />
              )}
              {!isAdmin && (
                <Button
                  kind="secondary"
                  icon="flag"
                  title={t('report.title')}
                  onPress={() =>
                    memberOnly(() =>
                      navigation.navigate('Report', {
                        type: 'club',
                        id: club.id,
                      }),
                    )
                  }
                />
              )}
            </Row>
          </>
        )}
      </View>
    </View>
  );
}

export function ClubScreen() {
  const { t } = useApp();
  const { id } = useRoute().params;
  const result = useGet(`/fan-clubs/${id}`);
  const club = result.data;
  // The server decides who can read the posts. This only avoids a request that would come back empty.
  const canRead =
    club?.status === 'approved' &&
    (club.visibility === 'public' || club.membership?.status === 'active');
  const posts = usePaged(
    '/posts',
    { club_id: id, feed: 'latest' },
    { enabled: Boolean(canRead) },
  );
  const renderItem = useCallback(
    ({ item }) => <PostCard post={item} club={club} />,
    [club],
  );
  if (result.isPending) return <Loading />;
  if (result.error)
    return <Problem error={result.error} onRetry={result.refetch} />;
  if (!canRead) {
    return (
      <Page result={result} style={s.noPadding}>
        <ClubHeader club={club} />
        {club.status === 'approved' && <Empty text={t('club.locked')} />}
      </Page>
    );
  }
  return (
    <PagedList
      result={posts}
      gap={false}
      renderItem={renderItem}
      header={<ClubHeader club={club} />}
      empty={t('club.noPosts')}
    />
  );
}

export function CreateClubScreen() {
  const { t, pick } = useApp();
  const navigation = useNavigation();
  // Groups started from a main group's page (such as Hero) start in that group.
  const categoryId = useRoute().params?.categoryId ?? '';
  const categories = useGet('/club-categories').data?.items ?? [];
  const [form, setForm] = useState({
    name: '',
    description: '',
    rules: '',
    category_id: categoryId,
    visibility: 'public',
  });
  const [cover, setCover] = useState(null);
  const set = key => value =>
    setForm(current => ({ ...current, [key]: value }));
  const upload = useAction(asset => api.upload(asset, 'club_cover'), {
    onSuccess: setCover,
  });
  async function chooseCover() {
    const result = await launchImageLibrary({
      mediaType: 'photo',
      maxWidth: 1600,
      maxHeight: 1600,
      quality: 0.85,
    });
    if (result.errorCode) Alert.alert(t('error.photos'));
    else if (result.assets?.[0]) upload.mutate(result.assets[0]);
  }
  const create = useAction(
    () =>
      api.post('/fan-clubs', {
        ...form,
        // Groups under a main group with stars (Hero, Director…) are star clubs; the rest are topic clubs.
        category: categories.find(c => c.id === form.category_id)?.profession ? 'celebrity' : 'topic',
        ...(cover && { cover_media_id: cover.id }),
      }),
    {
      refresh: ['/fan-clubs'],
      onSuccess: club => {
        navigation.replace('Club', { id: club.id });
        Alert.alert(t('club.sent'), t('club.sentHint'));
      },
    },
  );
  const choices = keys => keys.map(id => ({ id, name: t(`club.${id}`) }));
  return (
    <Page>
      <Txt color={colors.muted}>{t('club.createHint')}</Txt>
      <Field
        label={t('club.name')}
        value={form.name}
        onChangeText={set('name')}
        maxLength={80}
      />
      <Field
        label={t('club.description')}
        value={form.description}
        onChangeText={set('description')}
        multiline
        maxLength={1000}
        hint={t('club.descriptionHint')}
      />
      <Field
        label={t('club.rules')}
        value={form.rules}
        onChangeText={set('rules')}
        multiline
        maxLength={2000}
        hint={t('common.optional')}
      />
      <Choices
        label={t('club.mainGroup')}
        options={categories.map(c => ({ id: c.id, name: pick(c, 'name') }))}
        value={form.category_id}
        onChange={set('category_id')}
      />
      <Choices
        label={t('club.privacy')}
        options={choices(['public', 'private'])}
        value={form.visibility}
        onChange={set('visibility')}
      />
      {cover && (
        <Image source={{ uri: cover.url }} style={s.cover} accessible={false} />
      )}
      <Txt kind="small" color={colors.muted}>
        {t('club.coverNeeded')}
      </Txt>
      <Button
        kind="secondary"
        icon="image"
        title={t('club.cover')}
        busy={upload.isPending}
        onPress={chooseCover}
      />
      <Button
        title={t('club.submit')}
        busy={create.isPending}
        disabled={
          upload.isPending ||
          !cover ||
          !form.category_id ||
          form.name.trim().length < 3 ||
          form.description.trim().length < 10
        }
        onPress={() => create.mutate()}
      />
    </Page>
  );
}

const ACTIONS = {
  active: ['remove', 'ban'],
  pending: ['approve', 'reject'],
  banned: ['unban'],
};

export function ClubMembersScreen() {
  const { t } = useApp();
  const { club } = useRoute().params;
  const canManage =
    club.membership?.role === 'admin' &&
    club.membership.permissions.includes('members');
  const [status, setStatus] = useState('active');
  const act = useAction(
    ({ id, action }) =>
      api.post(`/fan-clubs/${club.id}/members/${id}`, { action }),
    { refresh: ['/fan-clubs'] },
  );
  const confirm = (member, action) =>
    Alert.alert(t(`club.${action}`), member.display_name, [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t(`club.${action}`),
        onPress: () => act.mutate({ id: member.id, action }),
      },
    ]);
  return (
    <PagedList
      result={usePaged(`/fan-clubs/${club.id}/members`, { status })}
      gap={false}
      empty={t('people.empty')}
      header={
        canManage && (
          <Choices
            scroll
            options={['active', 'pending', 'banned'].map(id => ({
              id,
              name: t(`club.list.${id}`),
            }))}
            value={status}
            onChange={setStatus}
          />
        )
      }
      renderItem={({ item }) => (
        <View>
          <PersonRow person={item}>
            {item.role === 'admin' && (
              <Txt kind="small" color={colors.accent}>
                {t('club.admin')}
              </Txt>
            )}
          </PersonRow>
          {canManage && item.role !== 'admin' && (
            <Row style={s.memberActions}>
              {ACTIONS[status].map(action => (
                <Button
                  key={action}
                  kind="secondary"
                  title={t(`club.${action}`)}
                  disabled={act.isPending}
                  onPress={() => confirm(item, action)}
                />
              ))}
            </Row>
          )}
        </View>
      )}
    />
  );
}

export function HidePostScreen() {
  const { t } = useApp();
  const navigation = useNavigation();
  const { clubId, postId, super: asSuper } = useRoute().params;
  const [reason, setReason] = useState('');
  // Super members use their own route, which tells the author and lets them appeal.
  const path = asSuper
    ? `/fan-clubs/${clubId}/posts/${postId}/super-hide`
    : `/fan-clubs/${clubId}/posts/${postId}/moderate`;
  const hide = useAction(
    () => api.post(path, { action: 'hide', reason: reason.trim() }),
    {
      refresh: ['/posts', '/fan-clubs'],
      onSuccess: () => navigation.goBack(),
    },
  );
  return (
    <Page>
      {asSuper && <Notice>{t('club.superHideHint')}</Notice>}
      <Field
        label={t('common.reason')}
        value={reason}
        onChangeText={setReason}
        multiline
        maxLength={400}
        hint={t('club.reasonHint')}
        autoFocus
      />
      <Button
        title={t('club.hidePost')}
        busy={hide.isPending}
        disabled={reason.trim().length < 3}
        onPress={() => hide.mutate()}
      />
    </Page>
  );
}

export function HiddenPostsScreen() {
  const { t } = useApp();
  const { id } = useRoute().params;
  const restore = useAction(
    postId =>
      api.post(`/fan-clubs/${id}/posts/${postId}/moderate`, {
        action: 'restore',
        reason: 'Restored by a club admin',
      }),
    { refresh: ['/posts', '/fan-clubs'] },
  );
  return (
    <PagedList
      result={usePaged(`/fan-clubs/${id}/hidden-posts`)}
      empty={t('club.noHidden')}
      renderItem={({ item }) => (
        <View style={s.headerBody}>
          <Txt kind="label">{item.author}</Txt>
          {item.body ? <Txt>{item.body}</Txt> : null}
          <Txt kind="small" color={colors.muted}>
            {item.moderation_note}
          </Txt>
          <Button
            kind="secondary"
            title={t('club.restore')}
            disabled={restore.isPending}
            onPress={() => restore.mutate(item.id)}
          />
        </View>
      )}
    />
  );
}

export function ClubAdminRequestScreen() {
  const { t } = useApp();
  const navigation = useNavigation();
  const { id } = useRoute().params;
  const [message, setMessage] = useState('');
  const send = useAction(
    () =>
      api.post(`/fan-clubs/${id}/admin-requests`, { message: message.trim() }),
    {
      onSuccess: () => {
        navigation.goBack();
        Alert.alert(t('club.adminSent'));
      },
    },
  );
  return (
    <Page>
      <Txt color={colors.muted}>{t('club.adminHint')}</Txt>
      <Field
        label={t('club.adminWhy')}
        value={message}
        onChangeText={setMessage}
        multiline
        maxLength={500}
        hint={t('common.optional')}
      />
      <Button
        title={t('common.send')}
        busy={send.isPending}
        onPress={() => send.mutate()}
      />
    </Page>
  );
}

const s = StyleSheet.create({
  flex: { flex: 1 },
  wrap: { flexWrap: 'wrap' },
  noPadding: { padding: 0 },
  tools: { padding: 16, paddingBottom: 8, gap: 12 },
  members: { gap: 6 },
  featured: { margin: 16, marginTop: 8 },
  featuredArt: { width: '100%', aspectRatio: 4 / 5, borderRadius: 16 },
  overlay: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    padding: 18,
    gap: 6,
  },
  more: { paddingHorizontal: 16, paddingTop: 8, paddingBottom: 12 },
  gridRow: { paddingHorizontal: 16, gap: 12 },
  cardArt: { width: '100%', borderRadius: 14 },
  cardText: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    padding: 12,
    gap: 2,
  },
  header: { marginBottom: 4 },
  headerBody: {
    padding: 16,
    gap: 14,
    borderBottomWidth: 1,
    borderBottomColor: colors.line,
  },
  cover: { width: '100%', aspectRatio: 4 / 3 },
  memberActions: { padding: 12, paddingLeft: 70, backgroundColor: colors.page },
});
