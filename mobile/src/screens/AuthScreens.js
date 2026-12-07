import { useNavigation } from '@react-navigation/native';
import React, { useEffect, useRef, useState } from 'react';
import { Image, ScrollView, StyleSheet, TextInput, useWindowDimensions, View } from 'react-native';
import { GoldCard, Logo } from '../components/brand';
import { PopIn, Pressy, reduceMotion } from '../components/motion';
import {
  Avatar,
  Button,
  Choices,
  Field,
  Icon,
  Notice,
  Page,
  Row,
  Txt,
} from '../components/ui';
import { useApp } from '../context/AppContext';
import { useAction, useErrorText, useGet } from '../hooks';
import { isMobile, phoneDigits } from '../lib/phone';
import { api, verifyOtp } from '../lib/api';
import { colors, glow, gradients } from '../theme';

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


/** Up to four pictures from the admin panel slide by at the top of the login screen. */
function LoginBanners() {
  const { banners } = useApp();
  const { width } = useWindowDimensions();
  const slides = banners.filter(b => b.placement === 'login' && b.image_url).slice(0, 4);
  const [index, setIndex] = useState(0);
  const scroller = useRef(null);
  const height = Math.round(width * 0.62);
  useEffect(() => {
    if (slides.length < 2 || reduceMotion()) return undefined;
    const timer = setTimeout(() => {
      const next = (index + 1) % slides.length;
      scroller.current?.scrollTo({ x: next * (width - 24), animated: true });
      setIndex(next);
    }, 4000);
    return () => clearTimeout(timer);
  }, [index, slides.length, width]);
  if (!slides.length) {
    return (
      <View style={[s.bannerBox, s.bannerEmpty, { height }]}>
        <View style={s.bannerLogo}>
          <Logo size={52} />
        </View>
      </View>
    );
  }
  return (
    <View style={[s.bannerBox, { height }]}>
      <ScrollView
        ref={scroller}
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        onMomentumScrollEnd={ev => setIndex(Math.round(ev.nativeEvent.contentOffset.x / (width - 24)))}
      >
        {slides.map(b => (
          <Image key={b.id} source={{ uri: b.image_url }} style={{ width: width - 24, height }} resizeMode="cover" accessibilityLabel={b.title} />
        ))}
      </ScrollView>
      <View style={s.bannerDots}>
        {slides.map((b, n) => (
          <View key={b.id} style={[s.bannerDot, n === index && s.bannerDotOn]} />
        ))}
      </View>
    </View>
  );
}

export function LoginScreen() {
  const { t, signedIn } = useApp();
  const navigation = useNavigation();
  const errorText = useErrorText();
  const phoneInput = useRef(null);
  const [phone, setPhone] = useState('');
  // Create Account uses the same code sign-in: a new number gets a new account, then the registration form.
  const [creating, setCreating] = useState(false);
  const phoneOk = isMobile(phone);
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
    <Page style={s.loginPage}>
      <LoginBanners />
      <View style={s.brand}>
        <Txt style={s.brandName} color={colors.accent}>
          ALLU BABA
        </Txt>
        <Txt style={s.brandTag} color={colors.accent}>
          FANS • CONNECT • CELEBRATE
        </Txt>
        <Txt kind="small" color={colors.ink} style={s.center}>
          {t('login.welcome')}
        </Txt>
      </View>
      <LanguageChoice />
      <GoldCard style={s.card}>
        <Txt kind="label" color={colors.cream}>
          {t(creating ? 'login.createTitle' : 'login.title')}
        </Txt>
        {!challenge ? (
          <>
            <Txt kind="small" color={colors.muted}>
              {t(creating ? 'auth.phone' : 'login.phone')}
            </Txt>
            <View style={s.phoneRow}>
              <Txt kind="label" color={colors.cream} style={s.prefix}>
                IN +91
              </Txt>
              <View style={s.prefixLine} />
              <TextInput
                ref={phoneInput}
                value={phone}
                onChangeText={value => setPhone(phoneDigits(value))}
                keyboardType="phone-pad"
                autoComplete="tel"
                placeholder={t('login.placeholder')}
                placeholderTextColor={colors.muted}
                cursorColor={colors.accent}
                style={s.phoneInput}
                accessibilityLabel={t('auth.phone')}
              />
            </View>
            <Button
              title={wait > 0 ? t('auth.resendIn', { n: wait }) : t(creating ? 'login.create' : 'login.continue')}
              busy={send.isPending}
              disabled={wait > 0 || !phoneOk}
              onPress={sendAgain}
            />
            {phone.length === 10 && !phoneOk ? (
              <Txt kind="small" color={colors.bad} style={s.center}>
                {t('login.badPhone')}
              </Txt>
            ) : (
              <Txt kind="small" color={colors.muted} style={s.center}>
                {t(creating ? 'login.createNote' : 'login.otpNote')}
              </Txt>
            )}
          </>
        ) : (
          <>
            <Txt kind="small" color={colors.muted}>
              {t('auth.sent', { phone })}
            </Txt>
            <CodeField value={code} onChange={setCode} autoFocus />
            <Button title={t(creating ? 'login.verifyCreate' : 'auth.signIn')} busy={verify.isPending} disabled={code.length !== 6} onPress={() => verify.mutate()} />
            <Row style={s.wrap}>
              <Button
                kind="secondary"
                title={wait > 0 ? t('auth.resendIn', { n: wait }) : t('auth.resend')}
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
        <View style={s.cardLine} />
        <Row style={s.secure}>
          <Icon name="shield-check" size={16} color={colors.accent} />
          <Txt kind="small" color={colors.ink}>
            {t('login.secure')}
          </Txt>
        </Row>
      </GoldCard>
      <Txt kind="small" color={colors.ink} style={s.center}>
        {t(creating ? 'login.have' : 'login.new')}{' '}
        <Txt
          kind="small"
          color={colors.accent}
          style={s.bold}
          accessibilityRole="button"
          onPress={() => {
            setCreating(!creating);
            setChallenge(null);
            send.reset();
            verify.reset();
            phoneInput.current?.focus();
          }}
        >
          {t(creating ? 'login.signInInstead' : 'login.create')}
        </Txt>
      </Txt>
      <Txt kind="small" color={colors.muted} style={s.center}>
        <Txt kind="small" color={colors.muted} accessibilityRole="link" onPress={() => navigation.navigate('Legal', { slug: 'terms' })}>
          {t('legal.terms')}
        </Txt>
        {'  ·  '}
        <Txt kind="small" color={colors.muted} accessibilityRole="link" onPress={() => navigation.navigate('Legal', { slug: 'privacy' })}>
          {t('legal.privacy')}
        </Txt>
      </Txt>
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

const s = StyleSheet.create({
  loginPage: { paddingHorizontal: 12, gap: 14 },
  bannerBox: { borderRadius: 18, overflow: 'hidden', backgroundColor: colors.raised, boxShadow: glow.soft },
  bannerEmpty: { backgroundImage: gradients.banner },
  bannerLogo: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  bannerDots: { position: 'absolute', bottom: 10, alignSelf: 'center', flexDirection: 'row', gap: 5 },
  bannerDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: 'rgba(255, 243, 214, 0.5)' },
  bannerDotOn: { width: 16, backgroundColor: colors.accent },
  brand: { alignItems: 'center', gap: 2 },
  brandName: { fontSize: 24, lineHeight: 30, fontWeight: '800', letterSpacing: 1 },
  brandTag: { fontSize: 11, lineHeight: 15, fontWeight: '700', letterSpacing: 1 },
  center: { textAlign: 'center' },
  bold: { fontWeight: '700' },
  card: { padding: 14, gap: 10 },
  phoneRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 52,
    paddingHorizontal: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.raised,
  },
  prefix: { fontSize: 15 },
  prefixLine: { width: 1, alignSelf: 'stretch', marginVertical: 10, backgroundColor: colors.border },
  phoneInput: { flex: 1, minHeight: 50, color: colors.cream, fontSize: 16 },
  cardLine: { height: 1, backgroundColor: colors.line, marginTop: 4 },
  secure: { justifyContent: 'center', gap: 6 },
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
