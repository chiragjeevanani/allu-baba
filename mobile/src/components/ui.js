import { Lucide } from '@react-native-vector-icons/lucide/static';
import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Image,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useApp } from '../context/AppContext';
import { useErrorText } from '../hooks';
import { colors, displayKinds, fonts, glow, posterColor, type } from '../theme';
import { FadeIn, Pressy, reduceMotion, useDrift } from './motion';

// Matches module/user/components/ui.jsx on the website piece by piece, so change both together.

// Android uses Roboto and Noto Sans Telugu by default. The browser copy of the app used for testing needs them named.
const bodyFont =
  Platform.OS === 'web'
    ? { fontFamily: 'Roboto, "Noto Sans Telugu", sans-serif' }
    : null;

const textOf = children =>
  [children]
    .flat(Infinity)
    .filter(x => typeof x === 'string' || typeof x === 'number')
    .join('');
/** Headings use a Telugu font when the text has Telugu letters, and the wide display font otherwise. */
export const displayFont = children => ({
  fontFamily: /[ఀ-౿]/.test(textOf(children))
    ? fonts.displayTelugu
    : fonts.display,
});

export const Icon = ({ name, size = 22, color = colors.ink }) => (
  <Lucide
    name={name}
    size={size}
    color={color}
    accessible={false}
    importantForAccessibility="no"
  />
);

export function Txt({ kind = 'body', color, style, children, ...props }) {
  const display = displayKinds.includes(kind);
  return (
    <Text
      {...props}
      style={[
        type[kind],
        display ? displayFont(children) : bodyFont,
        { color: color ?? (display ? colors.cream : colors.ink) },
        style,
      ]}
    >
      {children}
    </Text>
  );
}

const GOLD = require('../assets/images/gold.png');

/** The gold gradient behind buttons, chips and the chosen tab. Place it first inside a box with overflow hidden. */
export const GoldFill = () => (
  <Image
    source={GOLD}
    resizeMode="stretch"
    style={s.goldFill}
    accessible={false}
    importantForAccessibility="no"
  />
);

export const Row = ({ style, ...props }) => (
  <View {...props} style={[s.row, style]} />
);

const LOOKS = {
  primary: [colors.accent, colors.accent, colors.onAccent],
  gold: [colors.accent, colors.accent, colors.onAccent],
  red: [colors.red, colors.red, colors.onRed],
  secondary: ['transparent', colors.border, colors.ink],
  danger: ['transparent', colors.bad, colors.bad],
};

export function Button({
  title,
  onPress,
  kind = 'primary',
  icon,
  busy,
  disabled,
  style,
}) {
  const [background, border, text] = LOOKS[kind];
  const off = disabled || busy;
  const gold = kind === 'primary' || kind === 'gold';
  return (
    <Pressy
      accessibilityRole="button"
      accessibilityState={{ disabled: Boolean(off), busy: Boolean(busy) }}
      disabled={off}
      onPress={onPress}
      style={[
        s.button,
        { backgroundColor: background, borderColor: border },
        gold && s.goldButton,
        off && s.dim,
        style,
      ]}
    >
      {gold && <GoldFill />}
      {busy ? (
        <ActivityIndicator color={text} />
      ) : (
        icon && <Icon name={icon} size={19} color={text} />
      )}
      <Txt kind="label" color={text} style={s.shrink}>
        {title}
      </Txt>
    </Pressy>
  );
}

export function IconButton({ icon, label, onPress, color, size, filled }) {
  return (
    <Pressy
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      scaleTo={0.86}
      style={[s.iconButton, filled && s.iconFilled]}
    >
      {filled && <GoldFill />}
      <Icon name={icon} color={filled ? colors.onAccent : color} size={size} />
    </Pressy>
  );
}

export function Field({ label, hint, style, multiline, ...props }) {
  const [focused, setFocused] = useState(false);
  return (
    <View style={s.field}>
      {label && <Txt kind="label">{label}</Txt>}
      <TextInput
        accessibilityLabel={label ?? props.placeholder}
        placeholderTextColor={colors.muted}
        cursorColor={colors.accent}
        selectionColor={colors.accent}
        multiline={multiline}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        style={[
          s.input,
          bodyFont,
          multiline && s.multiline,
          focused && s.focused,
          style,
        ]}
        {...props}
      />
      {hint && (
        <Txt kind="small" color={colors.muted}>
          {hint}
        </Txt>
      )}
    </View>
  );
}

/** Chips for one choice, or for several when value is an array. */
export function Choices({ label, options, value, onChange, scroll, optional }) {
  const many = Array.isArray(value);
  const chips = options.map(option => {
    const on = many ? value.includes(option.id) : value === option.id;
    const press = () => {
      if (many)
        onChange(
          on ? value.filter(v => v !== option.id) : [...value, option.id],
        );
      else onChange(on && optional ? '' : option.id);
    };
    return (
      <Pressy
        key={option.id}
        accessibilityRole={many ? 'checkbox' : 'radio'}
        accessibilityState={many ? { checked: on } : { selected: on }}
        onPress={press}
        scaleTo={0.92}
        style={[s.chip, on && s.chipOn]}
      >
        {on && <GoldFill />}
        {on && many && <Icon name="check" size={16} color={colors.onAccent} />}
        <Txt
          kind="small"
          color={on ? colors.onAccent : colors.ink}
          style={on && s.strong}
        >
          {option.name}
        </Txt>
      </Pressy>
    );
  });
  return (
    <View style={label ? s.field : undefined}>
      {label && <Txt kind="label">{label}</Txt>}
      {scroll ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={s.chipScroll}
        >
          {chips}
        </ScrollView>
      ) : (
        <View style={s.chips}>{chips}</View>
      )}
    </View>
  );
}

/** Large text tabs with a marigold underline, such as the feed choices. */
export function TextTabs({ options, value, onChange }) {
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={s.textTabs}
    >
      {options.map(option => {
        const on = value === option.id;
        return (
          <Pressy
            key={option.id}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            onPress={() => onChange(option.id)}
            scaleTo={0.92}
            style={s.textTab}
          >
            <Txt kind="label" color={on ? colors.cream : colors.muted}>
              {option.name}
            </Txt>
            <Underline on={on} />
          </Pressy>
        );
      })}
    </ScrollView>
  );
}

function Underline({ on }) {
  const grow = useRef(new Animated.Value(on ? 1 : 0)).current;
  useEffect(() => {
    if (reduceMotion()) grow.setValue(on ? 1 : 0);
    else
      Animated.spring(grow, {
        toValue: on ? 1 : 0,
        useNativeDriver: true,
        speed: 18,
        bounciness: 6,
      }).start();
  }, [on, grow]);
  return (
    <Animated.View
      style={[
        s.underline,
        s.underlineOn,
        { opacity: grow, transform: [{ scaleX: grow }] },
      ]}
    />
  );
}

/** The switch's thumb slides across, and the track changes colour as it goes. */
function Track({ value }) {
  const slide = useRef(new Animated.Value(value ? 1 : 0)).current;
  useEffect(() => {
    if (reduceMotion()) slide.setValue(value ? 1 : 0);
    else
      Animated.spring(slide, {
        toValue: value ? 1 : 0,
        useNativeDriver: false,
        speed: 20,
        bounciness: 6,
      }).start();
  }, [value, slide]);
  const backgroundColor = slide.interpolate({
    inputRange: [0, 1],
    outputRange: [colors.border, colors.accent],
  });
  const thumbColor = slide.interpolate({
    inputRange: [0, 1],
    outputRange: [colors.cream, colors.cream],
  });
  const translateX = slide.interpolate({
    inputRange: [0, 1],
    outputRange: [0, 20],
  });
  return (
    <Animated.View style={[s.track, { backgroundColor }]}>
      <Animated.View
        style={[
          s.thumb,
          { backgroundColor: thumbColor, transform: [{ translateX }] },
        ]}
      />
    </Animated.View>
  );
}

/** A switch with its label. bare shows only the switch, for rows that show the label themselves. */
export function Toggle({ label, hint, value, onChange, disabled, bare }) {
  if (bare) {
    return (
      <Pressable
        accessibilityRole="switch"
        accessibilityLabel={label}
        accessibilityState={{ checked: value, disabled: Boolean(disabled) }}
        disabled={disabled}
        hitSlop={10}
        onPress={() => onChange(!value)}
        style={[s.bareToggle, disabled && s.dim]}
      >
        <Track value={value} />
      </Pressable>
    );
  }
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityLabel={label}
      accessibilityState={{ checked: value, disabled: Boolean(disabled) }}
      disabled={disabled}
      onPress={() => onChange(!value)}
      style={[s.row, s.toggle, disabled && s.dim]}
    >
      <View style={s.flex}>
        <Txt>{label}</Txt>
        {hint && (
          <Txt kind="small" color={colors.muted}>
            {hint}
          </Txt>
        )}
      </View>
      <Track value={value} />
    </Pressable>
  );
}

export function MenuItem({ icon, title, detail, onPress, danger }) {
  return (
    <Pressy
      accessibilityRole="button"
      onPress={onPress}
      scaleTo={0.98}
      style={({ pressed }) => [s.menuItem, pressed && s.pressed]}
    >
      {icon && (
        <View style={s.menuIcon}>
          <Icon
            name={icon}
            size={20}
            color={danger ? colors.bad : colors.accent}
          />
        </View>
      )}
      <View style={s.flex}>
        <Txt kind="label" color={danger ? colors.bad : colors.ink}>
          {title}
        </Txt>
        {detail ? (
          <Txt kind="small" color={colors.muted}>
            {detail}
          </Txt>
        ) : null}
      </View>
      <Icon name="chevron-right" size={18} color={colors.muted} />
    </Pressy>
  );
}

export function Avatar({ person, size = 42 }) {
  const shape = { width: size, height: size, borderRadius: size / 2 };
  if (person?.avatar_url)
    return (
      <Image
        source={{ uri: person.avatar_url }}
        style={shape}
        accessible={false}
      />
    );
  const initial = (person?.display_name ?? '?').trim().charAt(0);
  return (
    <View
      style={[s.avatar, shape]}
      importantForAccessibility="no-hide-descendants"
    >
      <Text
        style={[
          displayFont(initial),
          s.initial,
          { fontSize: size * 0.42, lineHeight: size * 0.75 },
        ]}
      >
        {initial}
      </Text>
    </View>
  );
}

// Twelve bands that darken smoothly, so no single step stands out.
const FADE = Array.from(
  { length: 12 },
  (_, i) => Math.round(0.9 * ((i + 1) / 12) ** 1.4 * 100) / 100,
);

/** Dark bands at the bottom of a picture, so text on top is easy to read. Bands look the same everywhere, unlike gradients. */
export function Fade({ height = '45%' }) {
  return (
    <View pointerEvents="none" style={[s.fade, { height }]}>
      {FADE.map(opacity => (
        <View key={opacity} style={[s.fadeBand, { opacity }]} />
      ))}
    </View>
  );
}

// The heading font's widest letters are about this wide for each point of font size.
const LETTER_WIDTH = 0.95;

/** The largest title size, up to the given one, at which the longest word fits on one line. */
function fitTitle(title, room, largest) {
  const longest = Math.max(
    1,
    ...String(title ?? '')
      .split(/\s+/)
      .map(word => [...word].length),
  );
  return Math.max(
    10,
    Math.min(largest, Math.floor(room / (longest * LETTER_WIDTH))),
  );
}

/** A picture, or a bold coloured poster with the title when there is none. */
/** bare: leave out the title on a coloured poster, because the caller shows its own. */
export function Art({
  url,
  title,
  seed,
  style,
  children,
  fade,
  bare,
  drift,
  titleSize = 22,
}) {
  const [background, text] = posterColor(seed ?? title);
  const [width, setWidth] = useState(0);
  const size = fitTitle(title, width - 24, titleSize);
  return (
    <View
      style={[s.art, style, !url && { backgroundColor: background }]}
      onLayout={
        url || bare ? undefined : e => setWidth(e.nativeEvent.layout.width)
      }
    >
      {url ? (
        drift ? (
          <DriftImage url={url} title={title} />
        ) : (
          <Image
            source={{ uri: url }}
            style={StyleSheet.absoluteFill}
            resizeMode="cover"
            accessibilityLabel={title}
          />
        )
      ) : bare ? null : (
        <View
          style={[s.artTitle, !width && s.hidden]}
          importantForAccessibility="no-hide-descendants"
        >
          <Txt
            kind="heading"
            color={text}
            numberOfLines={4}
            style={{ fontSize: size, lineHeight: size * 1.4 }}
          >
            {title}
          </Txt>
        </View>
      )}
      {fade && <Fade />}
      {children}
    </View>
  );
}

function DriftImage({ url, title }) {
  const drift = useDrift();
  return (
    <Animated.Image
      source={{ uri: url }}
      style={[StyleSheet.absoluteFill, drift]}
      resizeMode="cover"
      accessibilityLabel={title}
    />
  );
}

// Posters narrower than this show only the title's first letter, because the whole title won't fit.
const SMALL_POSTER = 70;

export const Poster = ({ url, title, width = 84, seed }) => {
  if (url || width >= SMALL_POSTER) {
    return (
      <Art
        url={url}
        title={title}
        seed={seed}
        titleSize={Math.max(11, width / 7)}
        style={[s.poster, { width, height: width * 1.5 }]}
      />
    );
  }
  const [background, text] = posterColor(seed ?? title);
  const initial = [...(title ?? '?').trim()][0] ?? '?';
  return (
    <View
      style={[
        s.art,
        s.poster,
        s.posterSmall,
        { width, height: width * 1.5, backgroundColor: background },
      ]}
      accessibilityLabel={title}
    >
      <Text
        style={[
          displayFont(initial),
          { color: text, fontSize: width * 0.5, lineHeight: width * 0.8 },
        ]}
      >
        {initial}
      </Text>
    </View>
  );
};

/**
 * A ticket stub for things you can book, join or claim. It has a dashed tear line with round notches,
 * and a small torn-off part on the right.
 */
export function Ticket({
  tone = 'accent',
  stub,
  onPress,
  children,
  label,
  notch = colors.page,
  style,
}) {
  const [background, text] = {
    accent: [colors.accent, colors.onAccent],
    red: [colors.red, colors.onRed],
    surface: [colors.surface, colors.ink],
  }[tone];
  const line = tone === 'surface' ? colors.border : text;
  const body = (
    <>
      <View style={s.ticketMain}>{children}</View>
      <View style={[s.tear, { borderColor: line }]} />
      <View style={s.ticketStub}>
        {stub ?? <Icon name="external-link" size={22} color={text} />}
      </View>
      <View style={[s.notch, s.notchTop, { backgroundColor: notch }]} />
      <View style={[s.notch, s.notchBottom, { backgroundColor: notch }]} />
    </>
  );
  const look = [s.ticket, { backgroundColor: background }, style];
  if (!onPress) return <View style={look}>{body}</View>;
  return (
    <Pressy
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      scaleTo={0.97}
      style={look}
    >
      {body}
    </Pressy>
  );
}
export const ticketText = tone =>
  ({ accent: colors.onAccent, red: colors.onRed, surface: colors.ink }[tone]);

const TONES = {
  good: [
    'approved',
    'active',
    'paid',
    'confirmed',
    'completed',
    'processed',
    'rewarded',
    'released',
    'in_cinemas',
    'overturned',
    'fulfilled',
  ],
  bad: ['rejected', 'failed', 'removed', 'suspended', 'disputed', 'hidden'],
};
export function Status({ value }) {
  const { t } = useApp();
  if (!value) return null;
  const tone = Object.keys(TONES).find(key => TONES[key].includes(value));
  return (
    <Txt
      kind="small"
      color={tone ? colors[tone] : colors.wait}
      style={s.strong}
    >
      {t(`status.${value}`)}
    </Txt>
  );
}

export const Notice = ({ children, bad }) => (
  <View style={[s.notice, bad && s.noticeBad]} accessibilityLiveRegion="polite">
    <Txt color={bad ? colors.bad : colors.wait}>{children}</Txt>
  </View>
);

export function Loading() {
  const { t } = useApp();
  return (
    <View style={s.center}>
      <ActivityIndicator
        size="large"
        color={colors.accent}
        accessibilityLabel={t('common.loading')}
      />
    </View>
  );
}

export function Problem({ error, onRetry }) {
  const { t } = useApp();
  const errorText = useErrorText();
  return (
    <View style={s.center}>
      <Txt style={s.centerText}>{errorText(error)}</Txt>
      {onRetry && (
        <Button
          kind="secondary"
          icon="refresh-cw"
          title={t('common.retry')}
          onPress={onRetry}
        />
      )}
    </View>
  );
}

export const Empty = ({ text, children }) => (
  <View style={s.center}>
    <Txt color={colors.muted} style={s.centerText}>
      {text}
    </Txt>
    {children}
  </View>
);

/** A scrolling page that handles loading, errors, pull to refresh and the keyboard. */
export function Page({ result, children, style }) {
  const insets = useSafeAreaInsets();
  if (result?.isPending) return <Loading />;
  if (result?.error && !result.data)
    return <Problem error={result.error} onRetry={result.refetch} />;
  return (
    <KeyboardAvoidingView
      behavior="padding"
      keyboardVerticalOffset={insets.top + 64}
      style={s.page}
    >
      <FadeIn style={s.flex}>
        <ScrollView
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={[
            s.pageContent,
            { paddingBottom: insets.bottom + 32 },
            style,
          ]}
          refreshControl={
            result && (
              <RefreshControl
                refreshing={result.isRefetching}
                onRefresh={result.refetch}
                colors={[colors.accent]}
              />
            )
          }
        >
          {children}
        </ScrollView>
      </FadeIn>
    </KeyboardAvoidingView>
  );
}

export const Section = ({ title, children }) => (
  <View style={s.section}>
    {title && (
      <Txt kind="heading" accessibilityRole="header">
        {title}
      </Txt>
    )}
    {children}
  </View>
);

const s = StyleSheet.create({
  flex: { flex: 1 },
  strong: { fontWeight: '600' },
  shrink: { flexShrink: 1, textAlign: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  dim: { opacity: 0.55 },
  pressed: { backgroundColor: colors.raised },
  button: {
    minHeight: 50,
    paddingHorizontal: 20,
    paddingVertical: 8,
    borderWidth: 1.5,
    borderRadius: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  iconButton: {
    width: 48,
    height: 48,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconFilled: {
    width: 44,
    height: 44,
    margin: 2,
    overflow: 'hidden',
    backgroundColor: colors.accent,
    boxShadow: glow.soft,
  },
  goldFill: {
    position: 'absolute',
    top: 0,
    left: 0,
    width: '100%',
    height: '100%',
  },
  goldButton: { overflow: 'hidden', borderWidth: 0, boxShadow: glow.soft },
  field: { gap: 6 },
  input: {
    minHeight: 50,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderWidth: 1.5,
    borderColor: colors.border,
    borderRadius: 12,
    backgroundColor: colors.surface,
    color: colors.ink,
    fontSize: 16,
  },
  multiline: { minHeight: 110, textAlignVertical: 'top' },
  focused: { borderColor: colors.accent },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chipScroll: {
    flexDirection: 'row',
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  chip: {
    minHeight: 44,
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderWidth: 1.5,
    borderColor: colors.border,
    borderRadius: 22,
    backgroundColor: colors.surface,
  },
  chipOn: {
    overflow: 'hidden',
    backgroundColor: colors.accent,
    borderColor: colors.accentLight,
  },
  textTabs: { flexDirection: 'row', gap: 22, paddingHorizontal: 16 },
  textTab: { minHeight: 48, justifyContent: 'center', paddingTop: 6 },
  underline: { height: 4, marginTop: 6, borderRadius: 2 },
  underlineOn: { backgroundColor: colors.accent },
  toggle: { minHeight: 52 },
  bareToggle: { alignSelf: 'flex-end' },
  track: {
    width: 50,
    height: 30,
    padding: 3,
    borderRadius: 15,
    backgroundColor: colors.border,
  },
  thumb: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: colors.cream,
  },
  menuItem: {
    minHeight: 64,
    paddingHorizontal: 16,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    backgroundColor: colors.page,
    borderBottomWidth: 1,
    borderBottomColor: colors.line,
  },
  menuIcon: {
    width: 40,
    height: 40,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surface,
  },
  avatar: {
    backgroundColor: colors.raised,
    alignItems: 'center',
    justifyContent: 'center',
  },
  initial: { color: colors.accent },
  art: { overflow: 'hidden', backgroundColor: colors.raised },
  poster: { borderRadius: 8 },
  hidden: { opacity: 0 },
  posterSmall: { alignItems: 'center', justifyContent: 'center' },
  artTitle: { flex: 1, padding: 12, justifyContent: 'flex-end' },
  fade: { position: 'absolute', left: 0, right: 0, bottom: 0 },
  fadeBand: { flex: 1, backgroundColor: colors.page },
  ticket: {
    flexDirection: 'row',
    alignItems: 'stretch',
    minHeight: 84,
    borderRadius: 14,
    overflow: 'hidden',
  },
  ticketMain: {
    flex: 1,
    paddingVertical: 14,
    paddingLeft: 18,
    paddingRight: 14,
    justifyContent: 'center',
    gap: 2,
  },
  tear: {
    width: 0,
    borderLeftWidth: 2,
    borderStyle: 'dashed',
    marginVertical: 14,
  },
  ticketStub: { width: 72, alignItems: 'center', justifyContent: 'center' },
  notch: {
    position: 'absolute',
    right: 62,
    width: 22,
    height: 22,
    borderRadius: 11,
  },
  notchTop: { top: -11 },
  notchBottom: { bottom: -11 },
  notice: { padding: 14, borderRadius: 12, backgroundColor: colors.waitSoft },
  noticeBad: { backgroundColor: colors.badSoft },
  center: {
    flex: 1,
    minHeight: 220,
    padding: 32,
    gap: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  centerText: { textAlign: 'center' },
  page: { flex: 1, backgroundColor: colors.page },
  pageContent: { padding: 16, gap: 18 },
  section: { gap: 10 },
});
