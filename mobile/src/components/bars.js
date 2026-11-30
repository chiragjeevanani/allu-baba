import React, { useEffect, useRef } from 'react';
import { Animated, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useApp } from '../context/AppContext';
import { colors } from '../theme';
import { Pressy, reduceMotion } from './motion';
import { Icon, IconButton, Txt } from './ui';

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
  return (
    <View style={[s.tabs, { paddingBottom: insets.bottom }]}>
      {state.routes.map((route, index) => {
        const { tabBarLabel, tabBarIconName, tabBarBadge } =
          descriptors[route.key].options;
        const active = state.index === index;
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
            <TabIcon name={tabBarIconName} active={active} />
            <Txt
              numberOfLines={1}
              color={active ? colors.cream : colors.muted}
              style={[s.tabLabel, active && s.tabLabelOn]}
            >
              {tabBarLabel}
            </Txt>
            {tabBarBadge ? (
              <View style={s.badge}>
                <Txt color={colors.onRed} style={s.badgeText}>
                  {tabBarBadge}
                </Txt>
              </View>
            ) : null}
          </Pressy>
        );
      })}
    </View>
  );
}

/** The marigold pill grows in behind the chosen tab, and its icon hops. */
function TabIcon({ name, active }) {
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
  return (
    <View style={s.pill}>
      <Animated.View
        style={[
          StyleSheet.absoluteFill,
          s.pillOn,
          { opacity: on, transform: [{ scaleX: on }] },
        ]}
      />
      <Animated.View style={{ transform: [{ translateY }] }}>
        <Icon
          name={name}
          size={22}
          color={active ? colors.onAccent : colors.muted}
        />
      </Animated.View>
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
    backgroundColor: colors.surface,
    borderTopWidth: 1,
    borderTopColor: colors.line,
    paddingTop: 6,
  },
  tab: {
    flex: 1,
    height: 64,
    alignItems: 'center',
    justifyContent: 'flex-start',
    gap: 4,
  },
  pill: {
    width: 60,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pillOn: { borderRadius: 16, backgroundColor: colors.accent },
  tabLabel: { fontSize: 12, lineHeight: 18 },
  tabLabelOn: { fontWeight: '700' },
  badge: {
    position: 'absolute',
    top: -2,
    left: '50%',
    marginLeft: 10,
    minWidth: 20,
    height: 20,
    paddingHorizontal: 5,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.red,
  },
  badgeText: { fontSize: 11, lineHeight: 14, fontWeight: '700' },
});
