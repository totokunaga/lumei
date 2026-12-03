import { Canvas, Circle, Group, Path, Skia, vec } from '@shopify/react-native-skia';
import { type ReactNode, useEffect, useRef } from 'react';
import { useColorScheme, View } from 'react-native';
import {
  cancelAnimation,
  useDerivedValue,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';

import { useScreenFocused } from '@/lib/use-screen-focused';

import { ringFillIn, ringMove, ringPing, useReduceMotion } from './motion';

/** The canvas's side, with room around the ring for the dot's pulse, and the ring's thickness, in points. */
const SIZE = 244;
const STROKE = 16;
/** The dot at the arc's end, a little wider than the arc, and how far its pulse grows. */
const DOT = 11;
const PING_REACH = 12;
const CENTER = SIZE / 2;
const RADIUS = CENTER - PING_REACH - 2 - STROKE / 2;

/** The track under the arc, as on home's rings, and the dot's rim, the screen's background. */
const TRACK = { light: 'rgba(0,0,0,0.08)', dark: 'rgba(255,255,255,0.12)' } as const;
const RIM = { light: '#FFFFFF', dark: '#000000' } as const;

/** The full circle the arc is trimmed from, starting at 3 o'clock; the group turns it to start at 12. */
const circle = (() => {
  const builder = Skia.PathBuilder.Make();
  builder.addCircle(CENTER, CENTER, RADIUS);
  return builder.detach();
})();

/** Props of `ProgressRing`. */
interface ProgressRingProps {
  /** How much of the ring is filled, 0–1; more than 1 fills it. */
  fill: number;
  /** The arc's color in light and dark mode. */
  color: { light: string; dark: string };
  /** What screen readers hear for the ring and its center, e.g. "Fixed expenses: ¥100,000, 33% of total income". */
  accessibilityLabel: string;
  /** Shown in the ring's center, e.g. an amount over a share. */
  children: ReactNode;
}

/**
 * Renders a large ring that fills clockwise from the top, with `children` in
 * its center, e.g. a period's fixed expenses against its income (BR-INC-02),
 * and a dot at the arc's end carrying a radar pulse, as home's rings do. It
 * fills from empty on first show, then moves to a new share. With Reduce
 * Motion it is in place at once, without the pulse, which also pauses while
 * the screen isn't in front. It reads as one element to screen readers.
 */
export function ProgressRing({ fill, color, accessibilityLabel, children }: ProgressRingProps) {
  const scheme = useColorScheme() === 'dark' ? 'dark' : 'light';
  const filled = useSharedValue(0);
  const shown = useRef(false);
  const target = Math.min(1, Math.max(0, fill));
  useEffect(() => {
    filled.set(withTiming(target, shown.current ? ringMove : ringFillIn));
    shown.current = true;
  }, [target, filled]);

  const reduceMotion = useReduceMotion();
  const pulsing = useScreenFocused() && !reduceMotion;
  const pulse = useSharedValue(0);
  useEffect(() => {
    if (pulsing) {
      pulse.set(0);
      pulse.set(withRepeat(withTiming(1, ringPing), -1, false));
    } else {
      cancelAnimation(pulse);
      pulse.set(0);
    }
    return () => cancelAnimation(pulse);
  }, [pulsing, pulse]);

  // The dot sits at the arc's end, clockwise from 12 o'clock.
  const dotX = useDerivedValue(
    () => CENTER + RADIUS * Math.cos(2 * Math.PI * filled.get() - Math.PI / 2),
  );
  const dotY = useDerivedValue(
    () => CENTER + RADIUS * Math.sin(2 * Math.PI * filled.get() - Math.PI / 2),
  );
  const pulseRadius = useDerivedValue(() => DOT + pulse.get() * PING_REACH);
  const pulseOpacity = useDerivedValue(() => (1 - pulse.get()) * 0.6);

  return (
    <View
      accessible
      accessibilityLabel={accessibilityLabel}
      style={{ width: SIZE, height: SIZE }}
      className="items-center justify-center self-center"
    >
      <Canvas style={{ position: 'absolute', width: SIZE, height: SIZE }}>
        <Circle
          cx={CENTER}
          cy={CENTER}
          r={RADIUS}
          color={TRACK[scheme]}
          style="stroke"
          strokeWidth={STROKE}
        />
        <Group transform={[{ rotate: -Math.PI / 2 }]} origin={vec(CENTER, CENTER)}>
          <Path
            path={circle}
            color={color[scheme]}
            style="stroke"
            strokeWidth={STROKE}
            strokeCap="round"
            end={filled}
          />
        </Group>
        {pulsing && (
          <Circle
            cx={dotX}
            cy={dotY}
            r={pulseRadius}
            color={color[scheme]}
            style="stroke"
            strokeWidth={2}
            opacity={pulseOpacity}
          />
        )}
        <Circle cx={dotX} cy={dotY} r={DOT} color={RIM[scheme]} />
        <Circle cx={dotX} cy={dotY} r={DOT - 3} color={color[scheme]} />
      </Canvas>
      <View style={{ maxWidth: SIZE - STROKE * 2 - 24 }} className="items-center gap-1">
        {children}
      </View>
    </View>
  );
}
