import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Animated, Easing, Image, Pressable, View } from 'react-native';
import { ORB_ART, ORB_SPEC } from './art';
import { theme, type Mood } from './theme';

// The voice bubble: the one primary button, and the face that shows what the app is doing.
//
// Built as the Claude Design motion spec says (OrbSpec artboard): pre-rendered images (glow, pool, ring, body, shade,
// hands; see scripts/make-assets.mjs) that only move, scale and fade, plus plain Views for the face. Every animation
// runs on the native driver, so the language model keeps the CPU (NFR-3). Thinking moves only the eyes and the glow.
// With "Remove animations" (NFR-10) nothing loops and each mood is the still frame from the mood sheet.
//
// The light is physically based and baked into those images (scripts/optics.mjs: Blinn-Phong, reflection, Snell,
// Fresnel). Here it stays right in motion: the key highlight turns back against the tilt (the light doesn't move), the
// floor pool dims by 1/h² and spreads as the body rises while the halo follows it, the Done hop falls under gravity
// with area-keeping squash, and the Confused wobble is a torsional spring.

const O = theme.orb;
const MO = O.motion;
const native = true;

export const ORB_LABEL: Record<Mood, string> = {
  waking: 'Getting ready',
  idle: 'Speak a command',
  listening: 'Stop listening',
  thinking: 'Thinking',
  speaking: 'Speaking. Tap to stop',
  done: 'Done. Speak another command',
  asking: 'Answer by voice',
  confused: 'Speak a command',
  cantHear: 'Try again',
  noVoice: 'Voice is not available on this phone. Type instead',
  caring: 'Speak a command',
};

type Eyes = 'closed' | 'pill' | 'big' | 'focus' | 'happy' | 'curious' | 'puzzled' | 'squeeze' | 'lid' | 'soft';
type Mouth = 'smile' | 'open' | 'flat' | 'o' | 'slant' | null;
const FACE: Record<Mood, { eyes: Eyes; mouth: Mouth; brow?: 'L' | 'R'; cheeks?: boolean; hands?: boolean }> = {
  waking: { eyes: 'closed', mouth: null },
  idle: { eyes: 'pill', mouth: 'smile' },
  listening: { eyes: 'big', mouth: null },
  thinking: { eyes: 'focus', mouth: 'flat' },
  speaking: { eyes: 'pill', mouth: 'open' },
  done: { eyes: 'happy', mouth: 'smile', cheeks: true },
  asking: { eyes: 'curious', mouth: 'o', brow: 'R' },
  confused: { eyes: 'puzzled', mouth: 'slant', brow: 'L' },
  cantHear: { eyes: 'squeeze', mouth: 'flat', hands: true },
  noVoice: { eyes: 'lid', mouth: null },
  // Safety moments (canvas "Safety moments"): soft eyes looking up at the card, no mouth. Never a smile there.
  caring: { eyes: 'soft', mouth: null },
};
/** The still pose of the tilt group (rotation in degrees, translateY as a share of the body height). */
const POSE: Partial<Record<Mood, { rot?: number; sx?: number; sy?: number; ty?: number }>> = {
  thinking: { sx: 0.95, sy: 0.95 },
  done: { ty: -0.06, sx: 1.05, sy: 0.95 },
  asking: { rot: -9 },
  confused: { rot: 6 },
  caring: { rot: -4 }, // a slight, attentive head tilt
};
const BREATHES = new Set<Mood>(['idle', 'speaking', 'asking']);
const BLINKS = new Set<Mood>(['idle', 'speaking', 'asking', 'caring']);
/** Slow, shallow breathing (6 s cycle, no float): resting for No voice, calming for Caring. */
const BREATHES_SLOW = new Set<Mood>(['noVoice', 'caring']);

type Props = {
  mood: Mood;
  size?: number;
  /** Voice level 0–10, used while listening. */
  level?: number;
  /** False with "Remove animations", or while the screen is hidden. */
  animate?: boolean;
  onPress?: () => void;
  disabled?: boolean;
  label?: string;
  /** Decorative copies (Welcome, empty Notes) are not buttons. */
  decorative?: boolean;
};

const sine = Easing.inOut(Easing.sin);
const loopOf = (v: Animated.Value, half: number, from = 0, to = 1) =>
  Animated.loop(
    Animated.sequence([
      Animated.timing(v, { toValue: to, duration: half, easing: sine, useNativeDriver: native }),
      Animated.timing(v, { toValue: from, duration: half, easing: sine, useNativeDriver: native }),
    ]),
  );

export function Orb({ mood, size = O.size.full, level = 0, animate = true, onPress, disabled, label, decorative }: Props) {
  const S = size;
  const H = S * 0.9;
  const box = Math.round(S * 1.6);
  const k = S / O.size.full;
  const m = O.mood[mood];
  const f = FACE[mood];

  const v = useRef({
    breathe: new Animated.Value(0),
    wake: new Animated.Value(1),
    pulse: new Animated.Value(1),
    level: new Animated.Value(0),
    rot: new Animated.Value(POSE[mood]?.rot ?? 0),
    sx: new Animated.Value(POSE[mood]?.sx ?? 1),
    sy: new Animated.Value(POSE[mood]?.sy ?? 1),
    ty: new Animated.Value((POSE[mood]?.ty ?? 0) * H),
    glance: new Animated.Value(0.5),
    blink: new Animated.Value(1),
    mouth: new Animated.Value(1),
    hands: new Animated.Value(1),
    fade: new Animated.Value(0),
    grow: new Animated.Value(1),
    sq: new Animated.Value(1), // squash and stretch: height × sq, width ÷ sq (the area stays the same)
  }).current;

  // Body crossfade between moods (180 ms); the face swaps at once.
  const [prev, setPrev] = useState<Mood | null>(null);
  const last = useRef(mood);
  useEffect(() => {
    const was = last.current;
    last.current = mood;
    if (!animate || was === mood) return setPrev(null);
    setPrev(was);
    v.fade.setValue(1);
    const a = Animated.timing(v.fade, { toValue: 0, duration: MO.crossfade, useNativeDriver: native });
    a.start(({ finished }) => finished && setPrev(null));
    return () => a.stop();
  }, [mood, animate, v]);

  // The tilt group: damped springs between poses (Animated.spring is x'' = −k(x − to) − c·x'). The Done hop and the
  // Confused wobble are one-shot physics: gravity and a torsional spring (theme.orb.motion has the constants).
  useEffect(() => {
    const p = POSE[mood] ?? {};
    const to = { rot: p.rot ?? 0, sx: p.sx ?? 1, sy: p.sy ?? 1, ty: (p.ty ?? 0) * H };
    if (!animate) {
      v.rot.setValue(to.rot);
      v.sx.setValue(to.sx);
      v.sy.setValue(to.sy);
      v.ty.setValue(to.ty);
      v.sq.setValue(1);
      return;
    }
    const t = (val: Animated.Value, toValue: number, duration: number, easing = Easing.out(Easing.quad)) =>
      Animated.timing(val, { toValue, duration, easing, useNativeDriver: native });
    let a: Animated.CompositeAnimation;
    if (mood === 'done') {
      // A hop under gravity: crouch, then a ballistic rise (out-quad: the speed falls linearly to 0 at the apex) and
      // fall (in-quad: it grows linearly to the landing). The body stretches along the motion in proportion to its
      // speed, and the landing squash settles on a spring started at the impact speed.
      const up = MO.hopUp;
      a = Animated.parallel([
        t(v.rot, 0, MO.fast),
        t(v.sx, 1, MO.fast),
        t(v.sy, 1, MO.fast),
        Animated.sequence([
          t(v.sq, 0.95, MO.crouch),
          Animated.parallel([
            t(v.ty, -MO.hopHeight * k, up),
            Animated.sequence([t(v.sq, 1.05, 50), t(v.sq, 1, up - 50, Easing.linear)]),
          ]),
          Animated.parallel([t(v.ty, 0, up, Easing.in(Easing.quad)), t(v.sq, 1.05, up, Easing.linear)]),
          Animated.spring(v.sq, { toValue: 1, ...MO.land, useNativeDriver: native }),
        ]),
      ]);
    } else if (mood === 'confused') {
      // A torsional spring: a sideways kick swings it past and back, settling on the puzzled tilt.
      a = Animated.parallel([
        Animated.spring(v.rot, { toValue: to.rot, ...MO.wobbleSpring, useNativeDriver: native }),
        t(v.sx, 1, MO.fast),
        t(v.sy, 1, MO.fast),
        t(v.ty, 0, MO.fast),
        t(v.sq, 1, MO.fast),
      ]);
    } else {
      const spring = mood === 'asking' ? MO.tilt : MO.spring;
      const sp = (val: Animated.Value, toValue: number) => Animated.spring(val, { toValue, ...spring, useNativeDriver: native });
      a = Animated.parallel([sp(v.rot, to.rot), sp(v.sx, to.sx), sp(v.sy, to.sy), sp(v.ty, to.ty), sp(v.sq, 1)]);
    }
    a.start();
    return () => a.stop();
  }, [mood, animate, H, k, v]);

  // Loops for the current mood. Never more than three at once, two while thinking.
  useEffect(() => {
    v.breathe.setValue(0);
    v.pulse.setValue(1);
    v.glance.setValue(0.5);
    v.blink.setValue(1);
    v.mouth.setValue(1);
    v.wake.setValue(1);
    v.hands.setValue(1);
    if (!animate) return;
    const running: Animated.CompositeAnimation[] = [];
    const run = (a: Animated.CompositeAnimation) => {
      running.push(a);
      a.start();
    };
    const timers: ReturnType<typeof setTimeout>[] = [];
    if (BREATHES.has(mood)) run(loopOf(v.breathe, MO.breathe / 2));
    if (BREATHES_SLOW.has(mood)) run(loopOf(v.breathe, MO.breatheSlow / 2));
    if (mood === 'thinking') {
      v.pulse.setValue(0);
      run(loopOf(v.pulse, MO.glow / 2));
      v.glance.setValue(0);
      run(loopOf(v.glance, MO.glance));
    }
    if (mood === 'idle' || mood === 'speaking') {
      run(loopOf(v.pulse, MO.glowSlow / 2, 1, 0));
    }
    if (mood === 'waking') {
      v.wake.setValue(0);
      const a = Animated.timing(v.wake, { toValue: 1, duration: MO.wake, easing: Easing.bezier(0.2, 0.8, 0.2, 1), useNativeDriver: native });
      running.push(a);
      a.start(({ finished }) => finished && run(loopOf(v.pulse, 1200, 1, 0))); // still loading past 2 s: a slow glow pulse
    }
    if (mood === 'speaking') {
      v.mouth.setValue(0.45);
      const st = (x: number) => Animated.timing(v.mouth, { toValue: x, duration: MO.speakCycle / 4, easing: sine, useNativeDriver: native });
      run(Animated.loop(Animated.sequence([st(1), st(0.6), st(0.95), st(0.45)])));
    }
    if (mood === 'cantHear') {
      v.hands.setValue(0);
      run(Animated.timing(v.hands, { toValue: 1, duration: MO.hands, easing: Easing.out(Easing.quad), useNativeDriver: native }));
    }
    if (BLINKS.has(mood)) {
      const [lo, hi] = MO.blinkEvery;
      const next = () => {
        timers.push(
          setTimeout(() => {
            Animated.sequence([
              Animated.timing(v.blink, { toValue: 0.1, duration: MO.blink / 2, useNativeDriver: native }),
              Animated.timing(v.blink, { toValue: 1, duration: MO.blink / 2, useNativeDriver: native }),
            ]).start();
            next();
          }, lo + Math.random() * (hi - lo)),
        );
      };
      next();
    }
    return () => {
      running.forEach((a) => a.stop());
      timers.forEach(clearTimeout);
    };
  }, [mood, animate, v]);

  // The voice level: every update springs, settling in about 180 ms.
  const lv = mood === 'listening' ? Math.max(0, Math.min(10, level)) : 0;
  useEffect(() => {
    if (!animate) return v.level.setValue(lv);
    const a = Animated.spring(v.level, { toValue: lv, ...MO.spring, useNativeDriver: native });
    a.start();
    return () => a.stop();
  }, [lv, animate, v]);

  // A size change (full, compact, small) is a scale spring from the old size.
  const lastSize = useRef(S);
  useEffect(() => {
    const was = lastSize.current;
    lastSize.current = S;
    if (!animate || was === S) return;
    v.grow.setValue(was / S);
    Animated.spring(v.grow, { toValue: 1, ...MO.spring, useNativeDriver: native }).start();
  }, [S, animate, v]);

  const d = useMemo(() => {
    const lvScale = v.level.interpolate({ inputRange: [0, 10], outputRange: [1, 1.12] });
    const slow = BREATHES_SLOW.has(mood);
    const floatY = v.breathe.interpolate({ inputRange: [0, 1], outputRange: [0, slow ? 0 : -3 * k] });
    // Squash keeps the area: width = 1/height. Sampled, as the native driver has no division. A squash pivots on the
    // floor, not the centre, so the body also moves down by H(1 − sq)/2 and its base stays where it lands.
    const SQ = [0.8, 0.85, 0.9, 0.95, 1, 1.05, 1.1, 1.15, 1.2];
    const squashW = v.sq.interpolate({ inputRange: SQ, outputRange: SQ.map((s) => 1 / s), extrapolate: 'clamp' });
    // The orb lights the floor from its centre, h0 above it. Lifted by ℓ (the hop plus the breathing float), h = h0 + ℓ:
    // the light reaching the floor falls as 1/h² and the pool spreads as h (cos θ/d², scripts/make-assets.mjs).
    const lift = Animated.add(v.ty, floatY); // negative = up
    const h0 = MO.floor * S;
    const LIFT = [-0.16, -0.12, -0.08, -0.04, 0, 0.04].map((x) => x * S);
    const atLift = (f: (h: number) => number) => lift.interpolate({ inputRange: LIFT, outputRange: LIFT.map((ty) => f(h0 - ty)), extrapolate: 'clamp' });
    return {
      glowOpacity: v.pulse.interpolate({ inputRange: [0, 1], outputRange: [m.glow * 0.65, m.glow] }),
      glowScale: v.level.interpolate({ inputRange: [0, 10], outputRange: [1, 1.2] }),
      glowLift: lift, // the halo is light scattered around the body: it goes where the body goes
      poolOpacity: atLift((h) => m.glow * 0.7 * (h0 / h) ** 2),
      poolScale: atLift((h) => h / h0),
      ringOpacity: v.level.interpolate({ inputRange: [0, 10], outputRange: [0.22, 0.62] }),
      ringScale: v.level.interpolate({ inputRange: [0, 10], outputRange: [1, 1.28] }),
      floatY,
      floatScale: Animated.multiply(
        v.breathe.interpolate({ inputRange: [0, 1], outputRange: [1, slow ? 1.015 : 1.03] }),
        v.wake.interpolate({ inputRange: [0, 1], outputRange: [0.92, 1] }),
      ),
      floatOpacity: v.wake.interpolate({ inputRange: [0, 1], outputRange: [m.opacity * 0.3, m.opacity] }),
      squashY: v.sq.interpolate({ inputRange: [0.8, 1.2], outputRange: [0.1 * H, -0.1 * H], extrapolate: 'clamp' }),
      tiltSX: Animated.multiply(Animated.multiply(v.sx, lvScale), squashW),
      tiltSY: Animated.multiply(Animated.multiply(v.sy, lvScale), v.sq),
      tiltRot: v.rot.interpolate({ inputRange: [-360, 360], outputRange: ['-360deg', '360deg'] }),
      glanceX: v.glance.interpolate({ inputRange: [0, 1], outputRange: [-3 * k, 3 * k] }),
      handScale: v.hands.interpolate({ inputRange: [0, 1], outputRange: [0.6, 1] }),
      // The key light is fixed in the room, so its highlight stays put while the body tilts: turn it back by the tilt.
      counterRot: v.rot.interpolate({ inputRange: [-360, 360], outputRange: ['360deg', '-360deg'] }),
    };
  }, [mood, m, k, S, H, v]);

  const G = S * O.glow;
  const go = (box - G) / 2;
  const R = S * 1.24;
  const PW = S * 1.15;
  const PH = S * 0.22;
  const bx = (box - S) / 2;
  const by = (box - H) / 2;

  const body = (
    <View style={{ position: 'absolute', left: bx, top: by, width: S, height: H }} pointerEvents="none">
      <Animated.View style={{ flex: 1, opacity: d.floatOpacity, transform: [{ translateY: d.floatY }, { scale: d.floatScale }] }}>
        <Animated.View
          style={[
            abs,
            { transform: [{ translateY: v.ty }, { translateY: d.squashY }, { rotate: d.tiltRot }, { scaleX: d.tiltSX }, { scaleY: d.tiltSY }] },
          ]}
        >
          <Body mood={mood} S={S} H={H} />
          {prev && (
            <Animated.View style={[abs, { opacity: v.fade }]}>
              <Body mood={prev} S={S} H={H} />
            </Animated.View>
          )}
          <Animated.View style={[abs, { transform: [{ translateX: d.glanceX }] }]}>
            <Face mood={mood} S={S} H={H} blink={v.blink} mouth={v.mouth} />
          </Animated.View>
          {/* The key light's Blinn-Phong highlight on the clear coat, turned about the body's centre against the tilt. */}
          <Animated.View
            style={{
              position: 'absolute',
              left: ((ORB_SPEC.x - 2) * S) / 180,
              top: ((ORB_SPEC.y - 2) * H) / 162,
              width: (ORB_SPEC.w * S) / 180,
              height: (ORB_SPEC.h * H) / 162,
              opacity: m.shade,
              transformOrigin: [S / 2 - ((ORB_SPEC.x - 2) * S) / 180, H / 2 - ((ORB_SPEC.y - 2) * H) / 162, 0],
              transform: [{ rotate: d.counterRot }],
            }}
          >
            <Image source={ORB_ART.bodySpec} style={{ width: '100%', height: '100%' }} />
          </Animated.View>
          {f.hands && <Hands S={S} H={H} mood={mood} opacity={v.hands} scale={d.handScale} />}
        </Animated.View>
      </Animated.View>
    </View>
  );

  const content = (
    <Animated.View style={[abs, { transform: [{ scale: v.grow }] }]} pointerEvents="none">
      <Animated.Image
        source={ORB_ART.glow}
        style={{
          position: 'absolute',
          left: go,
          top: go,
          width: G,
          height: G,
          tintColor: m.body,
          opacity: d.glowOpacity,
          transform: [{ translateY: d.glowLift }, { scale: d.glowScale }],
        }}
      />
      <Animated.Image
        source={ORB_ART.pool}
        style={{
          position: 'absolute',
          left: (box - PW) / 2,
          top: by + H - S * 0.04,
          width: PW,
          height: PH,
          tintColor: m.body,
          opacity: d.poolOpacity,
          transform: [{ scale: d.poolScale }],
        }}
      />
      {mood === 'listening' && (
        <Animated.Image
          source={ORB_ART.ring}
          style={{ position: 'absolute', left: (box - R) / 2, top: (box - R) / 2, width: R, height: R, tintColor: m.body, opacity: d.ringOpacity, transform: [{ scale: d.ringScale }] }}
        />
      )}
      {body}
    </Animated.View>
  );

  if (decorative) {
    return (
      <View style={{ width: box, height: box }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        {content}
      </View>
    );
  }
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      style={{ width: box, height: box }}
      accessibilityRole="button"
      accessibilityLabel={label ?? ORB_LABEL[mood]}
      accessibilityState={{ disabled: !!disabled }}
    >
      {content}
    </Pressable>
  );
}

const abs = { position: 'absolute', left: 0, top: 0, right: 0, bottom: 0 } as const;

/**
 * The body: the tinted silhouette, the rim colour, the lit side and the shading. Canvas 184 × 166 for a 180 × 162 body.
 * The layers never change within a mood, so Android renders them once into one GPU texture that is only moved, turned
 * and faded: each frame of the glow pulse repaints one image here instead of four (NFR-3).
 */
function Body({ mood, S, H }: { mood: Mood; S: number; H: number }) {
  const m = O.mood[mood];
  const w = (S * 184) / 180;
  const h = (H * 166) / 162;
  const st = { position: 'absolute' as const, left: 0, top: 0, width: w, height: h };
  return (
    <View style={{ position: 'absolute', left: (-S * 2) / 180, top: (-H * 2) / 162, width: w, height: h }} renderToHardwareTextureAndroid>
      <Image source={ORB_ART.bodyMask} style={[st, { tintColor: m.body }]} />
      <Image source={ORB_ART.bodyRim} style={[st, { tintColor: m.rim }]} />
      {/* The lit side and coloured light (glow in the rim, light through the edges): scripts/make-assets.mjs. */}
      <Image source={ORB_ART.bodyLight} style={[st, { tintColor: m.hi }]} />
      <Image source={ORB_ART.bodyShade} style={[st, { opacity: m.shade }]} />
    </View>
  );
}

const at = (x: number, y: number, w: number, h: number) => ({ position: 'absolute' as const, left: x - w / 2, top: y - h / 2, width: w, height: h });

function Face({ mood, S, H, blink, mouth }: { mood: Mood; S: number; H: number; blink: Animated.Value; mouth: Animated.Value }) {
  const f = FACE[mood];
  const ink = O.ink;
  const t = Math.max(3, S * 0.032);
  const cx = S / 2;
  const L = cx - S * 0.155;
  const R = cx + S * 0.155;
  const ey = H * 0.44;
  const cd = Math.max(3, S * 0.03);

  const catchlight = (w: number, h: number) => (
    <View style={{ position: 'absolute', left: w * 0.2, top: h * 0.16, width: cd, height: cd, borderRadius: cd / 2, backgroundColor: 'rgba(255, 255, 255, 0.9)' }} />
  );
  const pill = (x: number, y: number, w: number, h: number, key: string, shine = true) => (
    <Animated.View key={key} style={[at(x, y, w, h), { backgroundColor: ink, borderRadius: Math.min(w, h) / 2, transform: [{ scaleY: BLINKS.has(mood) ? blink : 1 }] }]}>
      {shine && catchlight(w, h)}
    </Animated.View>
  );
  const arc = (x: number, y: number, w: number, key: string, up = false) => (
    <Image key={key} source={ORB_ART.eyeArc} style={[at(x, y, w, w / 2), { tintColor: ink, transform: up ? [{ rotate: '180deg' }] : [] }]} />
  );
  const bar = (x: number, y: number, w: number, rot: number, key: string) => (
    <View key={key} style={[at(x, y, w, t), { backgroundColor: ink, borderRadius: t / 2, transform: [{ rotate: `${rot}deg` }] }]} />
  );

  const eyes: ReactNode[] = [];
  const pw = S * 0.085;
  const ph = S * 0.14;
  switch (f.eyes) {
    case 'pill':
      eyes.push(pill(L, ey, pw, ph, 'l'), pill(R, ey, pw, ph, 'r'));
      break;
    case 'soft': {
      // Shorter than the idle pills (calmer, less wide-eyed) and lifted a little: looking up at the card above.
      const h = S * 0.115;
      const y = ey - S * 0.012;
      eyes.push(pill(L, y, pw, h, 'l'), pill(R, y, pw, h, 'r'));
      break;
    }
    case 'big': {
      const y = ey - S * 0.015;
      eyes.push(pill(L, y, S * 0.105, S * 0.16, 'l'), pill(R, y, S * 0.105, S * 0.16, 'r'));
      break;
    }
    case 'focus': {
      const w = S * 0.09;
      const h = S * 0.085;
      const y = ey - S * 0.03;
      const ox = S * 0.035;
      const shape = { backgroundColor: ink, borderTopLeftRadius: w * 0.35, borderTopRightRadius: w * 0.35, borderBottomLeftRadius: w / 2, borderBottomRightRadius: w / 2 };
      eyes.push(<View key="l" style={[at(L + ox, y, w, h), shape]} />, <View key="r" style={[at(R + ox, y, w, h), shape]} />);
      break;
    }
    case 'closed':
      eyes.push(arc(L, ey + S * 0.03, S * 0.12, 'l'), arc(R, ey + S * 0.03, S * 0.12, 'r'));
      break;
    case 'happy':
      eyes.push(arc(L, ey, S * 0.125, 'l', true), arc(R, ey, S * 0.125, 'r', true));
      break;
    case 'curious':
      eyes.push(pill(L, ey, pw, ph, 'l'), pill(R, ey - S * 0.01, S * 0.11, S * 0.175, 'r'));
      break;
    case 'puzzled': {
      const dd = S * 0.095;
      eyes.push(
        <View key="l" style={[at(L, ey, dd, dd), { backgroundColor: ink, borderRadius: dd / 2 }]}>
          {catchlight(dd, dd)}
        </View>,
        bar(R, ey, S * 0.11, -8, 'r'),
      );
      break;
    }
    case 'squeeze': {
      const w = S * 0.1;
      // Two bars meeting at the inner end: "> <".
      const seg = (side: 'l' | 'r', rot: number) => (
        <View
          key={`${side}${rot}`}
          style={{
            position: 'absolute',
            left: 0,
            top: w / 2 - t / 2,
            width: w,
            height: t,
            backgroundColor: ink,
            borderRadius: t / 2,
            transformOrigin: [side === 'l' ? w - t / 2 : t / 2, t / 2, 0],
            transform: [{ rotate: `${rot}deg` }],
          }}
        />
      );
      eyes.push(
        <View key="l" style={at(L, ey, w, w)}>
          {seg('l', 28)}
          {seg('l', -28)}
        </View>,
        <View key="r" style={at(R, ey, w, w)}>
          {seg('r', -28)}
          {seg('r', 28)}
        </View>,
      );
      break;
    }
    case 'lid': {
      const w = S * 0.095;
      const h = S * 0.055;
      const shape = { backgroundColor: ink, borderBottomLeftRadius: w / 2, borderBottomRightRadius: w / 2 };
      eyes.push(<View key="l" style={[at(L, ey + S * 0.02, w, h), shape]} />, <View key="r" style={[at(R, ey + S * 0.02, w, h), shape]} />);
      break;
    }
  }

  const my = H * 0.66;
  let mouthEl: ReactNode = null;
  switch (f.mouth) {
    case 'smile':
      mouthEl = arc(cx, my, S * 0.12, 'm');
      break;
    case 'open': {
      const w = S * 0.12;
      const h = S * 0.095;
      mouthEl = <Animated.View style={[at(cx, my + S * 0.01, w, h), { backgroundColor: ink, borderRadius: h / 2, transform: [{ scaleY: mouth }] }]} />;
      break;
    }
    case 'flat':
      mouthEl = bar(cx + S * 0.035, my, S * 0.07, 0, 'm');
      break;
    case 'o':
      mouthEl = <View style={[at(cx, my, S * 0.06, S * 0.065), { backgroundColor: ink, borderRadius: S * 0.03 }]} />;
      break;
    case 'slant':
      mouthEl = bar(cx + S * 0.02, my, S * 0.085, -14, 'm');
      break;
  }

  const cheek = (x: number, key: string) => (
    <Image key={key} source={ORB_ART.pool} style={[at(x, H * 0.6, S * 0.14, S * 0.075), { tintColor: O.blush, opacity: 0.5 }]} />
  );

  return (
    <>
      {eyes}
      {f.brow === 'R' && bar(R, ey - S * 0.14, S * 0.1, -14, 'br')}
      {f.brow === 'L' && bar(L, ey - S * 0.1, S * 0.1, 12, 'bl')}
      {f.cheeks && [cheek(cx - S * 0.28, 'cl'), cheek(cx + S * 0.28, 'cr')]}
      {mouthEl}
    </>
  );
}

/** Hands over the ears (Can't hear). The art is a 33 × 45 ellipse in a 48 × 62 canvas, mapped to .22S × .3S. */
function Hands({ S, H, mood, opacity, scale }: { S: number; H: number; mood: Mood; opacity: Animated.Value; scale: Animated.AnimatedInterpolation<number> }) {
  const u = (S * 0.22) / 33;
  const hand = (x: number, key: string) => {
    const st = { position: 'absolute' as const, left: x - 24 * u, top: H * 0.42 - 29 * u, width: 48 * u, height: 62 * u };
    return (
      <Animated.View key={key} style={[st, { opacity, transform: [{ scale }] }]}>
        <Image source={ORB_ART.hand} style={[abs, { width: 48 * u, height: 62 * u, tintColor: O.mood[mood].body }]} />
        <Image source={ORB_ART.handShade} style={[abs, { width: 48 * u, height: 62 * u }]} />
      </Animated.View>
    );
  };
  return (
    <>
      {hand(S * 0.02, 'hl')}
      {hand(S * 0.98, 'hr')}
    </>
  );
}

/** The small bubble in the Home header: the idle body with its glow, no face. */
export function OrbMark({ size = 20 }: { size?: number }) {
  const m = O.mood.idle;
  const H = size * 0.9;
  const G = size * 2.4;
  return (
    <View style={{ width: size, height: H }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Image source={ORB_ART.glow} style={{ position: 'absolute', left: (size - G) / 2, top: (H - G) / 2, width: G, height: G, tintColor: m.body, opacity: 0.45 }} />
      <Body mood="idle" S={size} H={H} />
    </View>
  );
}
