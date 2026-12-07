import React from 'react';
import { ActivityIndicator, Image, StyleSheet, Text, View } from 'react-native';
import { useApp } from '../context/AppContext';
import { colors, fonts, glow } from '../theme';
import { Pressy } from './motion';
import { GoldFill, Icon, Txt } from './ui';

// The black and gold look from the client's designs. Matches module/user/components/brand.jsx on the website.

/**
 * "Allu Baba" in gold script, with a crown, as in the client's designs. When an admin uploads a logo
 * (Banners, "App logo"), that picture is shown instead.
 */
export function Logo({ size = 40, tagline }) {
  const { banners } = useApp();
  const custom = banners.find(b => b.placement === 'logo' && b.image_url);
  if (custom) {
    return (
      <Image
        source={{ uri: custom.image_url }}
        accessibilityRole="header"
        accessibilityLabel="Allu Baba"
        resizeMode="contain"
        style={{ width: size * 3.4, height: size * (tagline ? 2.6 : 2.2) }}
      />
    );
  }
  return (
    <View style={s.logo} accessibilityRole="header" accessibilityLabel="Allu Baba">
      <Icon name="crown" size={size * 0.62} color={colors.accent} />
      <Text style={[s.script, { fontSize: size, lineHeight: size * 1.15 }]}>
        Allu
      </Text>
      <Text
        style={[
          s.script,
          s.second,
          { fontSize: size, lineHeight: size * 1.15, marginLeft: size * 0.7 },
        ]}
      >
        Baba
      </Text>
      {tagline ? (
        <Text style={[s.tagline, { fontSize: size * 0.3 }]}>{tagline}</Text>
      ) : null}
    </View>
  );
}

/** The official YouTube and Instagram app icons, for links to those apps. */
const BRAND_ICONS = {
  youtube: require('../assets/brands/youtube.png'),
  instagram: require('../assets/brands/instagram.png'),
};
export function BrandIcon({ name, size = 28, round }) {
  return (
    <Image
      source={BRAND_ICONS[name]}
      accessible={false}
      style={{ width: size, height: size, borderRadius: round ? size / 2 : size * 0.23 }}
    />
  );
}

/** Gold script for short lines such as "Be a part of Allu Baba!". */
export const Script = ({ children, size = 20, style }) => (
  <Text style={[s.script, { fontSize: size, lineHeight: size * 1.3 }, style]}>
    {children}
    {/* Android cuts the slanted last letter at the end of the text, so a space keeps room for it. */}
    {typeof children === 'string' ? ' ' : null}
  </Text>
);

/** The gold seal next to the names of verified fans. */
export function Verified({ size = 16, label }) {
  return (
    <View
      accessible
      accessibilityLabel={label}
      style={[s.seal, { width: size, height: size, borderRadius: size / 2 }]}
    >
      <Icon name="check" size={size * 0.68} color={colors.onAccent} />
    </View>
  );
}

/** A small rounded button, such as Follow, Join or Following. on fills it with gold. */
export function Pill({ title, icon, on, onPress, busy, label, style, small }) {
  return (
    <Pressy
      accessibilityRole="button"
      accessibilityLabel={label ?? title}
      accessibilityState={{ busy: Boolean(busy) }}
      disabled={busy}
      onPress={onPress}
      scaleTo={0.92}
      style={[s.pill, on && s.pillOn, style]}
    >
      {on && <GoldFill />}
      {busy ? (
        <ActivityIndicator size="small" color={on ? colors.onAccent : colors.accent} />
      ) : (
        <>
          {icon && (
            <Icon name={icon} size={14} color={on ? colors.onAccent : colors.accent} />
          )}
          <Txt
            kind="small"
            color={on ? colors.onAccent : colors.cream}
            style={[s.pillText, small && s.pillSmall]}
            numberOfLines={1}
          >
            {title}
          </Txt>
        </>
      )}
    </Pressy>
  );
}

/** A dark card with a thin gold edge and a soft gold glow. */
export const GoldCard = ({ style, children, ...props }) => (
  <View {...props} style={[s.card, style]}>
    {children}
  </View>
);

const s = StyleSheet.create({
  logo: { alignItems: 'flex-start' },
  script: {
    fontFamily: fonts.script,
    color: colors.accent,
    textShadowColor: 'rgba(245, 184, 58, 0.55)',
    textShadowRadius: 10,
  },
  second: { marginTop: -8 },
  tagline: {
    marginTop: 2,
    marginLeft: 6,
    color: colors.accentLight,
    fontFamily: fonts.script,
  },
  seal: {
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.accent,
  },
  pill: {
    minHeight: 30,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    overflow: 'hidden',
    borderWidth: 1.5,
    borderColor: colors.accent,
    borderRadius: 16,
  },
  pillOn: { borderColor: colors.accentLight, backgroundColor: colors.accent },
  pillText: { fontWeight: '700', lineHeight: 18 },
  pillSmall: { fontSize: 12, lineHeight: 16 },
  card: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 18,
    backgroundColor: colors.surface,
    boxShadow: glow.soft,
  },
});
