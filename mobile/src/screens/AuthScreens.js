import { useNavigation } from '@react-navigation/native';
import React, { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { PopIn, Pressy } from '../components/motion';
import {
  Avatar,
  Button,
  Choices,
  Field,
  Icon,
  Notice,
  Page,
  Row,
  Section,
  Toggle,
  Txt,
} from '../components/ui';
import { useApp } from '../context/AppContext';
import { useAction, useErrorText, useGet } from '../hooks';
import { api, verifyOtp } from '../lib/api';
import { colors } from '../theme';

/** Counts down to zero, for the wait before another code can be sent. */
export function useCountdown() {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    if (seconds <= 0) return undefined;
    const timer = setTimeout(() => setSeconds(seconds - 1), 1000);
    return () => clearTimeout(timer);
  }, [seconds]);
  return [seconds, setSeconds];
}

export function CodeField({ value, onChange, ...props }) {
  const { t } = useApp();
  return (
    <Field
      label={t('auth.code')}
      value={value}
      onChangeText={text => onChange(text.replace(/\D/g, ''))}
      keyboardType="number-pad"
      autoComplete="sms-otp"
      textContentType="oneTimeCode"
      maxLength={6}
      style={s.code}
      {...props}
    />
  );
}

export function LanguageChoice({ label }) {
  const { languages, language, setLanguage } = useApp();
  return (
    <Choices
      label={label}
      options={languages.map(l => ({ id: l.code, name: l.native_name }))}
      value={language}
      onChange={setLanguage}
    />
  );
}

export function LoginScreen() {
  const { t, signedIn } = useApp();
  const navigation = useNavigation();
  const errorText = useErrorText();
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [challenge, setChallenge] = useState(null);
  const [wait, setWait] = useCountdown();

  const send = useAction(() => api.post('/auth/otp/request', { phone }), {
    quiet: true,
    onSuccess: result => {
      setChallenge(result);
      setCode('');
      setWait(result.resendIn);
      verify.reset();
    },
  });
  const verify = useAction(() => verifyOtp(challenge.challengeId, code), {
    quiet: true,
    onSuccess: async () => {
      await signedIn();
      if (navigation.canGoBack()) navigation.goBack();
    },
  });
  const sendAgain = () =>
    send.mutate(undefined, {
      onError: e => e.details?.retryAfter && setWait(e.details.retryAfter),
    });
  const error = send.error ?? verify.error;

  return (
    <Page>
      <LanguageChoice />
      <Txt kind="title" accessibilityRole="header">
        {t('auth.title')}
      </Txt>
      {!challenge ? (
        <>
          <Txt color={colors.muted}>{t('auth.intro')}</Txt>
          <Field
            label={t('auth.phone')}
            value={phone}
            onChangeText={setPhone}
            keyboardType="phone-pad"
            autoComplete="tel"
            placeholder="98765 43210"
            maxLength={20}
          />
          <Button
            title={wait > 0 ? t('auth.resendIn', { n: wait }) : t('auth.send')}
            busy={send.isPending}
            disabled={wait > 0 || phone.replace(/\D/g, '').length < 10}
            onPress={sendAgain}
          />
        </>
      ) : (
        <>
          <Txt color={colors.muted}>{t('auth.sent', { phone })}</Txt>
          <CodeField value={code} onChange={setCode} autoFocus />
          <Button
            title={t('auth.signIn')}
            busy={verify.isPending}
            disabled={code.length !== 6}
            onPress={() => verify.mutate()}
          />
          <Row style={s.wrap}>
            <Button
              kind="secondary"
              title={
                wait > 0 ? t('auth.resendIn', { n: wait }) : t('auth.resend')
              }
              disabled={wait > 0}
              busy={send.isPending}
              onPress={sendAgain}
            />
            <Button
              kind="secondary"
              title={t('auth.change')}
              onPress={() => {
                setChallenge(null);
                verify.reset();
              }}
            />
          </Row>
        </>
      )}
      {error && <Notice bad>{errorText(error)}</Notice>}
    </Page>
  );
}

export function useFavouriteOptions() {
  const { pick } = useApp();
  const celebrities = useGet('/celebrities?limit=50').data?.items ?? [];
  const movies = useGet('/movies?limit=50').data?.items ?? [];
  const genres = useGet('/genres').data?.items ?? [];
  const named = field => item => ({ id: item.id, name: pick(item, field) });
  return {
    celebrities: celebrities.map(named('name')),
    movies: movies.map(named('title')),
    genres: genres.map(named('name')),
  };
}

/** Keeps current favourites in the list even when they aren't in the first 50, so saving can't remove them. */
export const withCurrent = (options, current) => [
  ...current.filter(c => !options.some(o => o.id === c.id)),
  ...options,
];

export const GENDERS = ['female', 'male', 'other', 'undisclosed'];

/** Members choose the one star they're the biggest fan of, and join that star's official fan club. */
export function StarPicker({ value, onChange }) {
  const { t, pick } = useApp();
  const stars = useGet('/celebrities?fan_club=true&limit=50');
  return (
    <View style={s.field}>
      <Txt kind="label">{t('onboarding.fanOf')}</Txt>
      <Txt kind="small" color={colors.muted}>
        {t('onboarding.fanOfHint')}
      </Txt>
      <View style={s.stars}>
        {(stars.data?.items ?? []).map(star => {
          const on = value === star.id;
          return (
            <Pressy
              key={star.id}
              accessibilityRole="radio"
              accessibilityState={{ selected: on }}
              onPress={() => onChange(star.id)}
              style={s.star}
            >
              <View style={[s.starRing, on && s.starOn]}>
                <Avatar
                  person={{
                    display_name: pick(star, 'name'),
                    avatar_url: star.photo_url,
                  }}
                  size={72}
                />
                {on && (
                  <PopIn from={0.2} style={s.starCheck}>
                    <Icon name="check" size={14} color={colors.onAccent} />
                  </PopIn>
                )}
              </View>
              <Txt
                kind="small"
                color={on ? colors.accent : colors.ink}
                numberOfLines={2}
                style={s.starName}
              >
                {pick(star, 'name')}
              </Txt>
            </Pressy>
          );
        })}
      </View>
    </View>
  );
}

export function SocialFields({ form, set }) {
  const { t } = useApp();
  return (
    <>
      <Field
        label={t('profile.instagram')}
        value={form.instagram_url ?? ''}
        onChangeText={set('instagram_url')}
        placeholder="https://www.instagram.com/…"
        keyboardType="url"
        autoCapitalize="none"
        autoCorrect={false}
        hint={t('common.optional')}
      />
      <Field
        label={t('profile.youtube')}
        value={form.youtube_url ?? ''}
        onChangeText={set('youtube_url')}
        placeholder="https://www.youtube.com/@…"
        keyboardType="url"
        autoCapitalize="none"
        autoCorrect={false}
        hint={t('common.optional')}
      />
    </>
  );
}

export function OnboardingScreen() {
  const { t, language, setUser, signOut } = useApp();
  const navigation = useNavigation();
  const errorText = useErrorText();
  const [form, setForm] = useState({
    display_name: '',
    gender: '',
    fan_of_celebrity_id: '',
    instagram_url: '',
    youtube_url: '',
    referral_code: '',
    terms: false,
  });
  const set = key => value =>
    setForm(current => ({ ...current, [key]: value }));

  const save = useAction(
    () => {
      const { terms, referral_code: code, ...rest } = form;
      return api.post('/users/me/onboarding', {
        ...rest,
        preferred_language: language,
        accept_terms: terms,
        ...(code.trim() && { referral_code: code.trim() }),
      });
    },
    { quiet: true, onSuccess: setUser },
  );
  const leave = useAction(() => signOut());

  return (
    <Page>
      <Txt kind="title" accessibilityRole="header">
        {t('onboarding.title')}
      </Txt>
      <Txt color={colors.muted}>{t('onboarding.intro')}</Txt>
      <LanguageChoice label={t('profile.language')} />
      <Field
        label={t('profile.name')}
        value={form.display_name}
        onChangeText={set('display_name')}
        maxLength={60}
        autoComplete="name"
      />
      <Choices
        label={t('profile.gender')}
        options={GENDERS.map(id => ({ id, name: t(`gender.${id}`) }))}
        value={form.gender}
        onChange={set('gender')}
      />
      <StarPicker
        value={form.fan_of_celebrity_id}
        onChange={set('fan_of_celebrity_id')}
      />
      <SocialFields form={form} set={set} />
      <Field
        label={t('onboarding.referral')}
        value={form.referral_code}
        onChangeText={set('referral_code')}
        autoCapitalize="characters"
        maxLength={20}
        hint={t('common.optional')}
      />
      <Section>
        <Row style={s.wrap}>
          <Button
            kind="secondary"
            title={t('legal.terms')}
            onPress={() => navigation.navigate('Legal', { slug: 'terms' })}
          />
          <Button
            kind="secondary"
            title={t('legal.privacy')}
            onPress={() => navigation.navigate('Legal', { slug: 'privacy' })}
          />
        </Row>
        <Toggle
          label={t('onboarding.accept')}
          value={form.terms}
          onChange={set('terms')}
        />
      </Section>
      {save.error && <Notice bad>{errorText(save.error)}</Notice>}
      <Button
        title={t('onboarding.finish')}
        busy={save.isPending}
        disabled={
          !form.terms ||
          !form.gender ||
          !form.fan_of_celebrity_id ||
          form.display_name.trim().length < 2
        }
        onPress={() => save.mutate()}
      />
      <Button
        kind="secondary"
        title={t('settings.signOut')}
        busy={leave.isPending}
        onPress={() => leave.mutate()}
      />
    </Page>
  );
}

const s = StyleSheet.create({
  code: { fontSize: 24, letterSpacing: 8 },
  wrap: { flexWrap: 'wrap' },
  field: { gap: 6 },
  stars: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginTop: 6 },
  star: { width: 96, alignItems: 'center', gap: 6 },
  starRing: {
    padding: 3,
    borderRadius: 42,
    borderWidth: 3,
    borderColor: 'transparent',
  },
  starOn: { borderColor: colors.accent },
  starCheck: {
    position: 'absolute',
    right: 0,
    bottom: 0,
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.accent,
  },
  starName: { textAlign: 'center' },
});
