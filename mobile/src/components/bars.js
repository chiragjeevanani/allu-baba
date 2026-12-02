import React, { useEffect, useRef } from 'react';
import { Animated, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useApp } from '../context/AppContext';
import { useMemberOnly } from '../hooks';
import { colors, glow } from '../theme';
import { Pressy, reduceMotion } from './motion';
import { Avatar, Icon, IconButton, Txt } from './ui';

// The app's top and tab bars. The website has its own versions in module/user, so change both together.

/** Works for both the stack and the tabs. Only the stack passes "back". */
export function AppHeader({ navigation, route, options, back }) {
  const { t } = useApp();
  const insets = useSafeAreaInsets();
  const brand = options.title === 'ALLU BABA';
  return (
    <View style={[s.header, { paddingTop: insets.top }]}>
      <View style={[s.headerRow, !back && s.noBack]}>
        {back && (
          <IconButton
            icon="arrow-left"
            size={24}
            color={colors.cream}
            label={t('common.back')}
            onPress={navigation.goBack}
          />
        )}
        {options.titleIcon?.()}
        <Txt
          kind="title"
          accessibilityRole="header"
          numberOfLines={1}
          color={brand ? colors.accent : colors.cream}
          style={[s.title, back && s.titleSmall]}
        >
          {options.title ?? route.name}
        </Txt>
        {options.headerRight?.({})}
      </View>
    </View>
  );
}

export function AppTabBar({ state, descriptors, navigation }) {
  const insets = useSafeAreaInsets();
  const { user } = useApp();
  const memberOnly = useMemberOnly();
  return (
    <View style={[s.tabs, { paddingBottom: insets.bottom + 4 }]}>
      {state.routes.map((route, index) => {
        const { tabBarLabel, tabBarIconName, tabBarBadge } =
          descriptors[route.key].options;
        const active = state.index === index;
        // The middle button opens the post editor instead of a tab.
        if (route.name === 'Create') {
          return (
            <Pressy
              key={route.key}
              scaleTo={0.9}
              accessibilityRole="button"
              accessibilityLabel={tabBarLabel}
              onPress={() => memberOnly(() => navigation.navigate('CreatePost'))}
              style={s.tab}
            >
              <View style={s.create}>
                <Icon name="plus" size={32} color={colors.accent} />
              </View>
              <Txt numberOfLines={1} color={colors.accent} style={[s.tabLabel, s.tabLabelOn]}>
                {tabBarLabel}
              </Txt>
            </Pressy>
          );
        }
        const press = () => {
          const event = navigation.emit({
            type: 'tabPress',
            target: route.key,
            canPreventDefault: true,
          });
          if (!active && !event.defaultPrevented)
            navigation.navigate(route.name);
        };
        return (
          <Pressy
            key={route.key}
            scaleTo={0.9}
            accessibilityRole="tab"
            accessibilityLabel={
              tabBarBadge ? `${tabBarLabel}, ${tabBarBadge}` : tabBarLabel
            }
            accessibilityState={{ selected: active }}
            onPress={press}
            style={s.tab}
          >
            <TabIcon
              name={tabBarIconName}
              active={active}
              person={route.name === 'Me' && user?.onboarded_at ? user : null}
              label={tabBarLabel}
              dot={Boolean(tabBarBadge)}
            />
          </Pressy>
        );
      })}
    </View>
  );
}

/** The chosen tab sits in a gold-edged box with a gold line under it. Its icon hops when chosen. */
function TabIcon({ name, active, person, label, dot }) {
  const on = useRef(new Animated.Value(active ? 1 : 0)).current;
  const hop = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (reduceMotion()) {
      on.setValue(active ? 1 : 0);
      return;
    }
    Animated.spring(on, {
      toValue: active ? 1 : 0,
      useNativeDriver: true,
      speed: 16,
      bounciness: 8,
    }).start();
    if (active) {
      hop.setValue(0);
      Animated.sequence([
        Animated.timing(hop, {
          toValue: 1,
          duration: 120,
          useNativeDriver: true,
        }),
        Animated.spring(hop, {
          toValue: 0,
          useNativeDriver: true,
          speed: 14,
          bounciness: 14,
        }),
      ]).start();
    }
  }, [active, on, hop]);
  const translateY = hop.interpolate({
    inputRange: [0, 1],
    outputRange: [0, -4],
  });
  const tint = active ? colors.accent : colors.muted;
  return (
    <View style={s.tabBox}>
      <Animated.View
        style={[s.tabBoxOn, { opacity: on, transform: [{ scale: on.interpolate({ inputRange: [0, 1], outputRange: [0.8, 1] }) }] }]}
      />
      <Animated.View style={{ transform: [{ translateY }] }}>
        {person ? (
          <View style={[s.me, active && s.meOn]}>
            <Avatar person={person} size={28} />
          </View>
        ) : (
          <Icon name={name} size={24} color={tint} />
        )}
        {dot && <View style={s.dot} />}
      </Animated.View>
      <Txt numberOfLines={1} color={active ? colors.accent : colors.muted} style={[s.tabLabel, active && s.tabLabelOn]}>
        {label}
      </Txt>
      <Animated.View style={[s.underline, { opacity: on, transform: [{ scaleX: on }] }]} />
    </View>
  );
}

const s = StyleSheet.create({
  header: { backgroundColor: colors.page },
  headerRow: {
    height: 64,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 4,
    gap: 4,
  },
  noBack: { paddingLeft: 16, paddingRight: 8 },
  title: { flex: 1, fontSize: 24, lineHeight: 35 },
  titleSmall: { fontSize: 20, lineHeight: 30 },
  tabs: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    backgroundColor: '#0D0905',
    borderTopWidth: 1,
    borderTopColor: 'rgba(245, 184, 58, 0.35)',
    boxShadow: '0px -6px 18px rgba(245, 184, 58, 0.12)',
    paddingTop: 6,
    paddingHorizontal: 4,
  },
  tab: {
    flex: 1,
    height: 66,
    alignItems: 'center',
    justifyContent: 'flex-end',
  },
  tabBox: {
    width: '96%',
    maxWidth: 82,
    height: 62,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
  },
  tabBoxOn: {
    ...StyleSheet.absoluteFillObject,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: 'rgba(245, 184, 58, 0.45)',
    backgroundColor: 'rgba(245, 184, 58, 0.16)',
  },
  underline: {
    position: 'absolute',
    bottom: -4,
    width: 34,
    height: 3,
    borderRadius: 2,
    backgroundColor: colors.accent,
  },
  tabLabel: { fontSize: 12, lineHeight: 16 },
  tabLabelOn: { fontWeight: '700' },
  create: {
    width: 64,
    height: 64,
    marginBottom: 2,
    borderRadius: 32,
    borderWidth: 3,
    borderColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.page,
    boxShadow: glow.strong,
  },
  me: { borderRadius: 16, borderWidth: 2, borderColor: 'transparent' },
  meOn: { borderColor: colors.accent },
  dot: {
    position: 'absolute',
    top: -1,
    right: -3,
    width: 10,
    height: 10,
    borderRadius: 5,
    borderWidth: 1.5,
    borderColor: '#0D0905',
    backgroundColor: colors.red,
  },
});
