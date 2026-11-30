import React, { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, Pressable, Text } from 'react-native';

// Small animations that make the app feel alive. Every one of them is skipped when the phone asks for less motion.
// The website has the same ones in CSS (see "Motion" in module/user/styles/user.css), so change both together.

// Read once at start-up and kept up to date, so the first frame of a screen already knows whether to animate.
let reduced = false;
AccessibilityInfo.isReduceMotionEnabled()
  .then(value => {
    reduced = value;
  })
  .catch(() => {});
AccessibilityInfo.addEventListener?.('reduceMotionChanged', value => {
  reduced = value;
});
export const reduceMotion = () => reduced;

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);
const spring = (value, toValue, extra) => Animated.spring(value, { toValue, useNativeDriver: true, speed: 40, bounciness: 8, ...extra });

/**
 * A Pressable that shrinks a little under the finger and springs back. style can be a function of { pressed },
 * like Pressable's. scaleTo sets how far it shrinks: buttons use about 0.96, small icons about 0.88.
 */
export function Pressy({ style, scaleTo = 0.96, onPressIn, onPressOut, children, ...props }) {
  const scale = useRef(new Animated.Value(1)).current;
  const [pressed, setPressed] = useState(false);
  return (
    <AnimatedPressable
      {...props}
      onPressIn={event => {
        setPressed(true);
        if (!reduced) spring(scale, scaleTo, { bounciness: 0 }).start();
        onPressIn?.(event);
      }}
      onPressOut={event => {
        setPressed(false);
        if (!reduced) spring(scale, 1).start();
        onPressOut?.(event);
      }}
      style={[typeof style === 'function' ? style({ pressed }) : style, { transform: [{ scale }] }]}>
      {children}
    </AnimatedPressable>
  );
}

/** Rises and fades into place when it first appears. index staggers items in a list; only the first few wait. */
export function FadeIn({ index = 0, distance = 14, style, children }) {
  const progress = useRef(new Animated.Value(reduced ? 1 : 0)).current;
  useEffect(() => {
    if (reduced) return;
    Animated.timing(progress, {
      toValue: 1,
      duration: 320,
      delay: Math.min(index, 6) * 45,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start();
  }, [progress, index]);
  const translateY = progress.interpolate({ inputRange: [0, 1], outputRange: [distance, 0] });
  return <Animated.View style={[style, { opacity: progress, transform: [{ translateY }] }]}>{children}</Animated.View>;
}

/** Springs in from smaller whenever trigger changes, such as a newly chosen reaction. */
export function Pop({ trigger, from = 0.4, style, children }) {
  const scale = useRef(new Animated.Value(1)).current;
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    if (reduced) return;
    scale.setValue(from);
    spring(scale, 1, { speed: 14, bounciness: 14 }).start();
  }, [trigger, scale, from]);
  return <Animated.View style={[style, { transform: [{ scale }] }]}>{children}</Animated.View>;
}

/** Springs in once when it appears, such as a pop-up or a success tick. */
export function PopIn({ style, children, from = 0.85 }) {
  const progress = useRef(new Animated.Value(reduced ? 1 : 0)).current;
  useEffect(() => {
    if (!reduced) spring(progress, 1, { speed: 16, bounciness: 10 }).start();
  }, [progress]);
  const scale = progress.interpolate({ inputRange: [0, 1], outputRange: [from, 1] });
  const opacity = progress.interpolate({ inputRange: [0, 0.4, 1], outputRange: [0, 1, 1] });
  return <Animated.View style={[style, { opacity, transform: [{ scale }] }]}>{children}</Animated.View>;
}

/** A number that counts up to its value, such as an AB coins balance. Takes the same props as Text. */
export function CountUp({ value, style, ...props }) {
  const [shown, setShown] = useState(reduced ? value : 0);
  useEffect(() => {
    if (reduced) {
      setShown(value);
      return undefined;
    }
    const counter = new Animated.Value(0);
    const id = counter.addListener(({ value: v }) => setShown(Math.round(v)));
    Animated.timing(counter, { toValue: value, duration: 700, easing: Easing.out(Easing.cubic), useNativeDriver: false }).start(() =>
      setShown(value),
    );
    return () => counter.removeListener(id);
  }, [value]);
  return (
    <Text {...props} style={style}>
      {shown}
    </Text>
  );
}

/** Wiggles now and then, to draw the eye without being busy. Used on the Fan of the Day trophy. */
export function Wiggle({ children, every = 3200 }) {
  const turn = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (reduced) return undefined;
    const step = toValue => Animated.timing(turn, { toValue, duration: 90, useNativeDriver: true });
    const loop = Animated.loop(Animated.sequence([Animated.delay(every), step(1), step(-1), step(1), step(-1), step(0)]));
    loop.start();
    return () => loop.stop();
  }, [turn, every]);
  const rotate = turn.interpolate({ inputRange: [-1, 1], outputRange: ['-12deg', '12deg'] });
  return <Animated.View style={{ transform: [{ rotate }] }}>{children}</Animated.View>;
}

/** Slowly zooms a picture in and out, so large pictures feel like a film still. */
export function useDrift() {
  const scale = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    if (reduced) return undefined;
    const ease = Easing.inOut(Easing.sin);
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(scale, { toValue: 1.08, duration: 9000, easing: ease, useNativeDriver: true }),
        Animated.timing(scale, { toValue: 1, duration: 9000, easing: ease, useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [scale]);
  return { transform: [{ scale }] };
}
