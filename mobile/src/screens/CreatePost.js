import AsyncStorage from '@react-native-async-storage/async-storage';
import { useNavigation, useRoute } from '@react-navigation/native';
import React, { useEffect, useRef, useState } from 'react';
import { Image, KeyboardAvoidingView, Modal, Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { launchCamera, launchImageLibrary } from 'react-native-image-picker';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { GoldCard, Verified } from '../components/brand';
import { Pressy } from '../components/motion';
import { Avatar, Button, Choices, Icon, IconButton, Notice, Toggle, Txt } from '../components/ui';
import { useApp } from '../context/AppContext';
import { useAction, useErrorText, useGet } from '../hooks';
import { Alert } from '../lib/alert';
import { api } from '../lib/api';
import { colors, glow } from '../theme';
import { Stars } from '../components/PostCard';

// Create Post from the client's Excel sheet: where it goes, gallery, camera, links, previews and drafts.
// Matches module/user/pages/CreatePostPage.jsx on the website, so change both together.

const LIMIT = 2000;
const DRAFT = 'post_draft';

function Choice({ icon, title, onPress, disabled }) {
  return (
    <Pressy accessibilityRole="button" accessibilityLabel={title} disabled={disabled} onPress={onPress} scaleTo={0.96} style={[s.choice, disabled && s.dim]}>
      <Icon name={icon} size={24} color={colors.accent} />
      <Txt style={s.choiceText} color={colors.cream}>
        {title}
      </Txt>
    </Pressy>
  );
}

export function CreatePostScreen() {
  const { t, pick, user } = useApp();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const errorText = useErrorText();
  const params = useRoute().params ?? {};
  // Editing one of your posts: only the text, link and stars can change.
  const editing = params.edit ?? null;
  useEffect(() => {
    if (editing) navigation.setOptions({ title: t('post.edit') });
  }, [editing, navigation, t]);
  const [club, setClub] = useState(params.club ?? null);
  const [body, setBody] = useState(editing?.body ?? '');
  const [link, setLink] = useState(editing?.link_url ?? '');
  const [showLink, setShowLink] = useState(Boolean(editing?.link_url));
  const [movie, setMovie] = useState(params.movie ?? editing?.movie?.id ?? '');
  // 'poll' or 'review' when the post is one of those.
  const [mode, setMode] = useState(editing?.kind === 'review' ? 'review' : null);
  const [question, setQuestion] = useState('');
  const [answers, setAnswers] = useState(['', '']);
  const [rating, setRating] = useState(editing?.rating ?? 0);
  const [announcement, setAnnouncement] = useState(false);
  const [files, setFiles] = useState([]); // { key, uri, kind, id, error }
  const [picking, setPicking] = useState(false);
  const [saved, setSaved] = useState(false);
  const movies = useGet('/movies?limit=20').data?.items ?? [];
  const myClubs = useGet('/fan-clubs?mine=true&limit=50').data?.items?.filter(c => c.membership?.status === 'active') ?? [];
  const uploading = files.some(f => !f.id && !f.error);
  const hasVideo = files.some(f => f.kind === 'video');

  // A draft comes back when the editor opens, unless it was opened for a particular club or movie.
  const loaded = useRef(false);
  useEffect(() => {
    if (loaded.current) return;
    loaded.current = true;
    if (params.club || params.movie || editing) return;
    AsyncStorage.getItem(DRAFT)
      .then(text => {
        const draft = text && JSON.parse(text);
        if (!draft) return;
        setBody(draft.body ?? '');
        setLink(draft.link ?? '');
        setShowLink(Boolean(draft.link));
        setFiles((draft.files ?? []).filter(f => f.id));
      })
      .catch(() => {});
  });
  // Saves a draft a moment after typing stops.
  useEffect(() => {
    if (!loaded.current || editing) return undefined;
    const timer = setTimeout(() => {
      const draft = { body, link, files: files.filter(f => f.id) };
      if (!body && !link && !draft.files.length) return;
      AsyncStorage.setItem(DRAFT, JSON.stringify(draft))
        .then(() => setSaved(true))
        .catch(() => {});
    }, 800);
    setSaved(false);
    return () => clearTimeout(timer);
  }, [body, link, files, editing]);

  async function upload(asset) {
    const key = `${asset.uri}-${Date.now()}`;
    const update = change => setFiles(all => all.map(f => (f.key === key ? { ...f, ...change } : f)));
    setFiles(all => [...all, { key, uri: asset.uri, kind: asset.type?.startsWith('video') ? 'video' : 'photo' }]);
    try {
      const media = await api.upload(asset, 'post');
      update({ id: media.id });
    } catch (error) {
      update({ error });
    }
  }
  async function pickFrom(source, mediaType) {
    setPicking(false);
    const options = {
      mediaType,
      selectionLimit: mediaType === 'video' ? 1 : 6 - files.length,
      // Smaller photos upload faster. The server also limits them to 1600 pixels.
      maxWidth: 1600,
      maxHeight: 1600,
      quality: 0.85,
      saveToPhotos: false,
    };
    const result = await (source === 'camera' ? launchCamera(options) : launchImageLibrary(options));
    if (result.didCancel) return;
    if (result.errorCode) Alert.alert(t(source === 'camera' ? 'error.camera' : 'error.photos'));
    // One at a time, because the server limits how many uploads it handles at once.
    for (const asset of result.assets ?? []) await upload(asset);
  }
  // The photo and video buttons on Home open the picker straight away.
  const started = useRef(false);
  useEffect(() => {
    if (started.current || !params.choose) return;
    started.current = true;
    pickFrom('library', params.choose === 'video' ? 'video' : 'photo');
  });

  const filled = answers.map(a => a.trim()).filter(Boolean);
  const publish = useAction(
    () =>
      editing
        ? api.patch(`/posts/${editing.id}`, {
            body: body.trim(),
            link_url: link.trim() || null,
            ...(editing.kind === 'review' && rating && { rating }),
          })
        : api.post('/posts', {
            body: body.trim(),
            media_ids: files.filter(f => f.id).map(f => f.id),
            ...(link.trim() && { link_url: link.trim() }),
            ...(movie && { movie_id: movie }),
            ...(club && { club_id: club.id, is_announcement: announcement }),
            ...(mode === 'poll' && { poll: { question: question.trim(), options: filled } }),
            ...(mode === 'review' && { rating }),
          }),
    {
      refresh: ['/posts', '/profiles', '/points', '/club-categories'],
      onSuccess: post => {
        AsyncStorage.removeItem(DRAFT).catch(() => {});
        navigation.goBack();
        if (post.status === 'pending') Alert.alert(t('post.inReview'));
      },
    },
  );
  const failed = files.find(f => f.error);
  const ready =
    mode === 'poll'
      ? filled.length >= 2
      : mode === 'review'
        ? Boolean(movie && rating && body.trim())
        : body.trim() || link.trim() || files.some(f => f.id);
  const chooseClub = () =>
    Alert.alert(t('create.chooseClub'), undefined, [
      { text: t('common.cancel'), style: 'cancel' },
      { text: t('create.everyone'), onPress: () => setClub(null) },
      ...myClubs.slice(0, 8).map(c => ({ text: c.name, onPress: () => setClub(c) })),
    ]);
  const saveDraft = () =>
    AsyncStorage.setItem(DRAFT, JSON.stringify({ body, link, files: files.filter(f => f.id) }))
      .then(() => navigation.goBack())
      .catch(() => navigation.goBack());

  return (
    <KeyboardAvoidingView behavior="padding" style={s.page}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={[s.content, { paddingBottom: insets.bottom + 24 }]}>
        <View style={s.topRow}>
          {saved && (
            <View style={s.saved}>
              <Icon name="circle-check" size={16} color={colors.good} />
              <Txt kind="small" color={colors.ink}>
                {t('create.draftSaved')}
              </Txt>
            </View>
          )}
        </View>
        <GoldCard style={s.editor}>
          <View style={s.author}>
            <View style={s.ring}>
              <Avatar person={user} size={40} />
            </View>
            <View style={s.flex}>
              <View style={s.nameLine}>
                <Txt kind="label" color={colors.cream} numberOfLines={1} style={s.shrink}>
                  {user?.display_name}
                </Txt>
                {user?.subscription?.verified_badge && <Verified size={16} label={t('post.verified')} />}
              </View>
              <Txt kind="small" color={colors.muted} numberOfLines={1}>
                @{user?.username}
                {user?.designation ? (
                  <Txt kind="small" color={colors.accent}>
                    {'  ·  '}
                    {pick(user.designation, 'name')}
                  </Txt>
                ) : null}
              </Txt>
            </View>
          </View>
          <TextInput
            value={body}
            onChangeText={setBody}
            placeholder={t(mode === 'review' ? 'create.reviewPlaceholder' : 'create.placeholder')}
            placeholderTextColor={colors.muted}
            cursorColor={colors.accent}
            selectionColor={colors.accent}
            multiline
            maxLength={LIMIT}
            autoFocus={!params.choose}
            style={s.input}
            accessibilityLabel={t('create.placeholder')}
          />
          <Txt kind="small" color={colors.muted} style={s.counter}>
            {body.length}/{LIMIT}
          </Txt>
        </GoldCard>

        {!editing && (
        <View style={s.targets}>
          <Pressy accessibilityRole="button" onPress={() => setClub(null)} style={[s.target, !club && s.targetOn]}>
            <Icon name="globe" size={17} color={colors.cream} />
            <Txt kind="small" color={colors.cream} numberOfLines={1}>
              {t('create.postTo')}{' '}
              <Txt kind="small" color={colors.accent} style={s.bold}>
                {t('create.everyone')}
              </Txt>
            </Txt>
          </Pressy>
          <Pressy accessibilityRole="button" onPress={chooseClub} style={[s.target, club && s.targetOn]}>
            <Icon name="users-round" size={17} color={colors.cream} />
            <Txt kind="small" color={club ? colors.accent : colors.cream} numberOfLines={1} style={s.shrink}>
              {club ? club.name : t('create.chooseClub')}
            </Txt>
            <Icon name="chevron-down" size={16} color={colors.accent} />
          </Pressy>
        </View>

        )}

        {!editing && (
          <View style={s.choices}>
            <Choice icon="image" title={t('create.photo')} disabled={uploading || files.length >= 6 || hasVideo || mode === 'poll'} onPress={() => pickFrom('library', 'photo')} />
            <Choice icon="circle-play" title={t('create.video')} disabled={uploading || files.length > 0 || mode === 'poll'} onPress={() => pickFrom('library', 'video')} />
            <Choice icon="camera" title={t('create.camera')} disabled={uploading || files.length >= 6 || hasVideo || mode === 'poll'} onPress={() => setPicking(true)} />
            <Choice icon="link" title={t('create.link')} onPress={() => setShowLink(!showLink)} />
            <Choice icon="chart-bar" title={t('create.poll')} disabled={files.length > 0} onPress={() => setMode(mode === 'poll' ? null : 'poll')} />
            <Choice icon="clapperboard" title={t('create.review')} onPress={() => setMode(mode === 'review' ? null : 'review')} />
          </View>
        )}

        {mode === 'poll' && (
          <GoldCard style={s.extra}>
            <Txt kind="label" color={colors.cream}>
              {t('create.poll')}
            </Txt>
            <TextInput
              value={question}
              onChangeText={setQuestion}
              placeholder={t('create.pollQuestion')}
              placeholderTextColor={colors.muted}
              maxLength={200}
              style={s.answer}
              accessibilityLabel={t('create.pollQuestion')}
            />
            {answers.map((answer, i) => (
              <View key={i} style={s.answerRow}>
                <TextInput
                  value={answer}
                  onChangeText={text => setAnswers(all => all.map((a, j) => (j === i ? text : a)))}
                  placeholder={t('create.pollAnswer', { n: i + 1 })}
                  placeholderTextColor={colors.muted}
                  maxLength={80}
                  style={[s.answer, s.flex]}
                  accessibilityLabel={t('create.pollAnswer', { n: i + 1 })}
                />
                {answers.length > 2 && (
                  <IconButton icon="x" size={16} color={colors.muted} label={t('common.remove')} onPress={() => setAnswers(all => all.filter((_, j) => j !== i))} />
                )}
              </View>
            ))}
            {answers.length < 4 && (
              <Button kind="secondary" icon="plus" title={t('create.pollAdd')} onPress={() => setAnswers(all => [...all, ''])} />
            )}
          </GoldCard>
        )}

        {mode === 'review' && (
          <GoldCard style={s.extra}>
            <Txt kind="label" color={colors.cream}>
              {t('create.reviewStars')}
            </Txt>
            <View style={s.starPicker} accessibilityRole="radiogroup">
              {[1, 2, 3, 4, 5].map(n => (
                <Pressy key={n} accessibilityRole="radio" accessibilityState={{ selected: rating === n }} accessibilityLabel={`${n} / 5`} onPress={() => setRating(n)} scaleTo={0.85}>
                  <Txt style={s.starPick} color={n <= rating ? colors.accent : colors.border}>
                    ★
                  </Txt>
                </Pressy>
              ))}
            </View>
            {rating ? <Stars value={rating} size={14} /> : null}
            {!editing && !movie && (
              <Txt kind="small" color={colors.muted}>
                {t('create.reviewMovie')}
              </Txt>
            )}
          </GoldCard>
        )}

        {(showLink || editing) && (
          <TextInput
            value={link}
            onChangeText={setLink}
            placeholder="https://www.instagram.com/… or https://youtu.be/…"
            placeholderTextColor={colors.muted}
            keyboardType="url"
            autoCapitalize="none"
            autoCorrect={false}
            style={s.link}
            accessibilityLabel={t('post.link')}
          />
        )}

        {files.length > 0 && (
          <GoldCard style={s.previews}>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.previewRow}>
              {files.map(file => (
                <View key={file.key} style={s.preview}>
                  {file.kind === 'photo' ? <Image source={{ uri: file.uri }} style={s.previewImage} /> : <View style={[s.previewImage, s.videoThumb]}><Icon name="play" size={28} color={colors.cream} /></View>}
                  {!file.id && !file.error && (
                    <View style={s.previewState}>
                      <Txt kind="small" color={colors.cream}>
                        {t('post.uploading')}
                      </Txt>
                    </View>
                  )}
                  <View style={s.remove}>
                    <IconButton icon="x" size={16} color={colors.cream} label={t('common.remove')} onPress={() => setFiles(all => all.filter(f => f.key !== file.key))} />
                  </View>
                </View>
              ))}
            </ScrollView>
          </GoldCard>
        )}
        {failed && <Notice bad>{errorText(failed.error)}</Notice>}

        {!editing && movies.length > 0 && (
          <Choices scroll optional label={t('post.movie')} options={movies.map(m => ({ id: m.id, name: pick(m, 'title') }))} value={movie} onChange={setMovie} />
        )}
        {club?.membership?.role === 'admin' && club.membership.permissions?.includes('publish') && (
          <Toggle label={t('club.makeAnnouncement')} hint={t('club.makeAnnouncementHint')} value={announcement} onChange={setAnnouncement} />
        )}

        <Button icon={editing ? 'check' : 'send'} title={t(editing ? 'common.save' : 'create.publish')} busy={publish.isPending} disabled={!ready || uploading} onPress={() => publish.mutate()} style={s.publish} />
        {!editing && <Button kind="secondary" icon="save" title={t('create.saveDraft')} disabled={!ready} onPress={saveDraft} style={s.draft} />}
      </ScrollView>

      <Modal transparent animationType="fade" visible={picking} onRequestClose={() => setPicking(false)}>
        <Pressable style={s.shade} onPress={() => setPicking(false)} accessibilityLabel={t('common.close')}>
          <View style={[s.sheet, { paddingBottom: insets.bottom + 16 }]}>
            <Button icon="camera" title={t('create.cameraPhoto')} onPress={() => pickFrom('camera', 'photo')} />
            <Button kind="secondary" icon="video" title={t('create.cameraVideo')} disabled={files.length > 0} onPress={() => pickFrom('camera', 'video')} />
          </View>
        </Pressable>
      </Modal>
    </KeyboardAvoidingView>
  );
}

const s = StyleSheet.create({
  flex: { flex: 1 },
  shrink: { flexShrink: 1 },
  bold: { fontWeight: '700' },
  dim: { opacity: 0.5 },
  page: { flex: 1, backgroundColor: colors.page },
  content: { padding: 14, gap: 12 },
  topRow: { flexDirection: 'row', justifyContent: 'flex-end', minHeight: 8 },
  saved: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.border,
  },
  editor: { padding: 12, gap: 8 },
  author: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  nameLine: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  extra: { padding: 12, gap: 10 },
  answerRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  answer: {
    minHeight: 44,
    paddingHorizontal: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    color: colors.cream,
    fontSize: 16,
  },
  starPicker: { flexDirection: 'row', gap: 6 },
  starPick: { fontSize: 36, lineHeight: 42 },
  ring: { borderRadius: 24, borderWidth: 1.5, borderColor: colors.accent },
  input: {
    minHeight: 120,
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.raised,
    color: colors.cream,
    fontSize: 16,
    textAlignVertical: 'top',
  },
  counter: { alignSelf: 'flex-end' },
  targets: { flexDirection: 'row', gap: 8 },
  target: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 44,
    paddingHorizontal: 12,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  targetOn: { borderColor: colors.accent },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  choice: {
    width: '48%',
    flexGrow: 1,
    minHeight: 82,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    padding: 8,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  choiceText: { fontSize: 13, lineHeight: 17, fontWeight: '600', textAlign: 'center' },
  link: {
    minHeight: 48,
    paddingHorizontal: 14,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    color: colors.cream,
    fontSize: 15,
  },
  previews: { padding: 8 },
  previewRow: { gap: 8 },
  preview: { width: 120, height: 90, borderRadius: 10, overflow: 'hidden' },
  previewImage: { width: '100%', height: '100%' },
  videoThumb: { alignItems: 'center', justifyContent: 'center', backgroundColor: colors.raised },
  previewState: { ...StyleSheet.absoluteFillObject, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.shade },
  remove: { position: 'absolute', top: -4, right: -4, transform: [{ scale: 0.8 }] },
  publish: { minHeight: 56, borderRadius: 28, marginTop: 4, boxShadow: glow.strong },
  draft: { minHeight: 50, borderRadius: 25, borderColor: colors.accent },
  shade: { flex: 1, justifyContent: 'flex-end', backgroundColor: colors.shade },
  sheet: { padding: 16, gap: 10, borderTopLeftRadius: 20, borderTopRightRadius: 20, backgroundColor: colors.surface },
});
