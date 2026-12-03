import React, { useEffect, useRef } from 'react';
import { Animated, Easing, StyleSheet, View } from 'react-native';
import { colors } from '../theme';
import { reduceMotion } from './motion';
import { Icon } from './ui';

// The big circle in the middle of the Payment screen. While the server is confirming a payment a gold ring keeps
// turning. When it is paid the ring becomes a green tick that springs in with a ripple; a payment that didn't
// go through gets a red cross. The website draws the same thing in CSS (.payment-progress in user.css).

const SIZE = 112;
const spring = (value, toValue) => Animated.spring(value, { toValue, useNativeDriver: true, speed: 14, bounciness: 12 });

export default function PaymentProgress({ status, label }) {
  const waiting = !status || ['created', 'pending'].includes(status);
  const done = status === 'paid' || status === 'refunded';
  const turn = useRef(new Animated.Value(0)).current;
  const pop = useRef(new Animated.Value(waiting ? 0 : 1)).current;
  const ripple = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!waiting || reduceMotion()) return undefined;
    turn.setValue(0);
    const loop = Animated.loop(
      Animated.timing(turn, { toValue: 1, duration: 1100, easing: Easing.linear, useNativeDriver: true }),
    );
    loop.start();
    return () => loop.stop();
  }, [waiting, turn]);

  useEffect(() => {
    if (waiting) return;
    if (reduceMotion()) {
      pop.setValue(1);
      return;
    }
    pop.setValue(0);
    ripple.setValue(0);
    Animated.parallel([
      spring(pop, 1),
      Animated.timing(ripple, { toValue: 1, duration: 900, easing: Easing.out(Easing.cubic), useNativeDriver: true }),
    ]).start();
  }, [waiting, pop, ripple]);

  const rotate = turn.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] });
  const tone = done ? colors.good : colors.bad;
  return (
    <View style={s.box} accessible accessibilityRole="progressbar" accessibilityLabel={label}
      accessibilityState={{ busy: waiting }}>
      {waiting ? (
        <>
          <View style={[s.ring, s.track]} />
          <Animated.View style={[s.ring, s.arc, { transform: [{ rotate }] }]} />
          <Icon name="wallet" size={38} color={colors.accent} />
        </>
      ) : (
        <>
          <Animated.View
            pointerEvents="none"
            style={[
              s.ring,
              {
                borderColor: tone,
                opacity: ripple.interpolate({ inputRange: [0, 1], outputRange: [0.7, 0] }),
                transform: [{ scale: ripple.interpolate({ inputRange: [0, 1], outputRange: [1, 1.6] }) }],
              },
            ]}
          />
          <Animated.View style={[s.badge, { backgroundColor: tone, transform: [{ scale: pop }] }]}>
            <Icon name={done ? 'check' : 'x'} size={56} color={colors.onAccent} />
          </Animated.View>
        </>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  box: { width: SIZE, height: SIZE, alignItems: 'center', justifyContent: 'center', alignSelf: 'center' },
  ring: { position: 'absolute', width: SIZE, height: SIZE, borderRadius: SIZE / 2, borderWidth: 6 },
  track: { borderColor: colors.accentSoft },
  arc: { borderColor: 'transparent', borderTopColor: colors.accent, borderRightColor: colors.accent },
  badge: { width: SIZE, height: SIZE, borderRadius: SIZE / 2, alignItems: 'center', justifyContent: 'center' },
});
