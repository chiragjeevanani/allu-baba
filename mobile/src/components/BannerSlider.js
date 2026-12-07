import React, { useEffect, useRef, useState } from 'react';
import { Image, Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useApp } from '../context/AppContext';
import { openLink } from '../lib/links';
import { colors } from '../theme';
import { reduceMotion } from './motion';
import { Txt } from './ui';

/**
 * Pictures from the admin panel (Banners) for one place in the app, such as 'clubs' or 'tickets'.
 * They slide by on their own; a picture with a link opens it. Shows nothing when there are none.
 * Matches module/user/components/BannerSlider.jsx on the website.
 */
export default function BannerSlider({ placement, ratio = 0.42, inset = 12, style }) {
  const { banners, pick, t } = useApp();
  const { width: screen } = useWindowDimensions();
  const slides = banners.filter(b => b.placement === placement && b.image_url);
  const width = screen - inset * 2;
  const height = Math.round(width * ratio);
  const [index, setIndex] = useState(0);
  const scroller = useRef(null);
  useEffect(() => {
    if (slides.length < 2 || reduceMotion()) return undefined;
    const timer = setTimeout(() => {
      const next = (index + 1) % slides.length;
      scroller.current?.scrollTo({ x: next * width, animated: true });
      setIndex(next);
    }, 4500);
    return () => clearTimeout(timer);
  }, [index, slides.length, width]);
  if (!slides.length) return null;
  const current = slides[index] ?? slides[0];
  return (
    <View style={[s.box, { width, height, marginHorizontal: inset }, style]}>
      <ScrollView
        ref={scroller}
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        onMomentumScrollEnd={e => setIndex(Math.round(e.nativeEvent.contentOffset.x / width))}
      >
        {slides.map((b, i) => (
          <Pressable
            key={b.id}
            accessibilityRole={b.link_url ? 'link' : 'image'}
            accessibilityLabel={`${pick(b, 'title')}. ${t('home.banner', { n: i + 1, total: slides.length })}`}
            disabled={!b.link_url}
            onPress={() => openLink(b.link_url, t('error.link'))}
            style={{ width, height }}
          >
            <Image source={{ uri: b.image_url }} style={StyleSheet.absoluteFill} resizeMode="cover" />
          </Pressable>
        ))}
      </ScrollView>
      <View style={s.foot} pointerEvents="none">
        <View style={s.title}>
          <Txt style={s.titleText} color={colors.cream} numberOfLines={1}>
            {pick(current, 'title')}
          </Txt>
        </View>
        {slides.length > 1 && (
          <View style={s.dots}>
            {slides.map((b, i) => (
              <View key={b.id} style={[s.dot, i === index && s.dotOn]} />
            ))}
          </View>
        )}
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  box: { borderRadius: 18, overflow: 'hidden', borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  foot: { position: 'absolute', left: 10, right: 10, bottom: 8, flexDirection: 'row', alignItems: 'center', gap: 8 },
  title: {
    flexShrink: 1,
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: 12,
    backgroundColor: 'rgba(11, 8, 5, 0.65)',
  },
  titleText: { fontSize: 12, lineHeight: 16, fontWeight: '700' },
  dots: { flexDirection: 'row', gap: 4, marginLeft: 'auto' },
  dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: 'rgba(255, 255, 255, 0.5)' },
  dotOn: { width: 16, backgroundColor: colors.accent },
});
