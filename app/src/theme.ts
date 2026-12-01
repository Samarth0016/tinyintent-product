// Every visual token lives here, so a re-skin touches one file (D2). Dark theme only. Values come from the Claude
// Design canvas "TinyIntent redesign" (Tokens artboard), plus the in-between shades its screens use.
export const theme = {
  color: {
    bg: '#0D0C11', // near-black for AMOLED
    surface: '#1A1820', // cards, chips, field
    surfaceHigh: '#25222D', // rows inside cards
    sunken: '#141219', // the log and code blocks
    sunkenLine: '#24212B',
    text: '#F5F2ED', // 17.4:1 on bg
    textSoft: '#DCD7E3', // notice body
    muted: '#AFA9BA', // 8.5:1 on bg, 7.7:1 on surface
    line: '#39343F', // borders, 1.5 dp minimum
    cardLine: '#2C2833',
    fieldLine: '#2E2A35',
    accent: '#FFB38A', // Go, action hints, focus
    accentText: '#FFC7A8', // apricot text on an accent tint
    onAccent: '#2B1407', // 10:1 on accent
    ok: '#86E5C1', // Done status, listening
    warn: '#FFD07A', // notices and failures, never red
    warnLine: '#3A3426',
    think: '#C3B8FF', // "Thinking…"
    ask: '#8CC8FF', // asking and the contact picker
    askText: '#BFE0FF',
    askLine: '#2C3A4C',
    unclear: '#FFB8CA', // not understood
    torch: '#FFD66E',
    care: '#F0C4A8', // safety moments (plan 8.7): the Support card's tile and the Caring orb
    careLine: '#3D302C',
  },
  space: { xs: 4, s: 8, m: 16, l: 24, xl: 40 },
  radius: { s: 12, m: 20, l: 24, pill: 999 },
  font: {
    hero: 56, // countdown, time, percentage
    title: 26,
    body: 17,
    small: 14,
    label: 15,
    status: 16,
    sentence: 19,
    heading: 24,
    heard: 30,
    brand: 40,
    // Bundled by plugins/with-fonts.js; React Native finds them by file name. Never combine with fontWeight.
    display: 'Outfit-SemiBold',
    displayMedium: 'Outfit-Medium',
    text: 'Inter-Regular',
    textMedium: 'Inter-Medium',
    textBold: 'Inter-SemiBold',
    mono: 'JetBrainsMono-Regular',
  },
  /** NFR-10: minimum touch target, dp. */
  touch: 48,
  /** The one primary button: the orb, full size. */
  mic: 152,
  /** Room for Android's navigation bar under edge-to-edge content (the A32's 3-button bar). */
  inset: { bottom: 48 },
  orb: {
    size: { full: 152, compact: 96, small: 112 },
    glow: 2.3, // × size
    ink: '#1B1420', // the face
    blush: '#FF7084',
    mood: {
      waking: { body: '#FFB38A', hi: '#FFE3D2', rim: '#E5835A', glow: 0.16, opacity: 0.6, shade: 1 },
      idle: { body: '#FFB38A', hi: '#FFE3D2', rim: '#EE8A5C', glow: 0.42, opacity: 1, shade: 1 },
      listening: { body: '#7FE3BE', hi: '#D6FFEF', rim: '#3DB98E', glow: 0.55, opacity: 1, shade: 1 },
      thinking: { body: '#A99BFF', hi: '#E4DEFF', rim: '#7663EC', glow: 0.42, opacity: 1, shade: 1 },
      speaking: { body: '#FFB38A', hi: '#FFE3D2', rim: '#EE8A5C', glow: 0.5, opacity: 1, shade: 1 },
      done: { body: '#FFD66E', hi: '#FFF3CC', rim: '#EBAA2E', glow: 0.55, opacity: 1, shade: 1 },
      asking: { body: '#8CC8FF', hi: '#DDEFFF', rim: '#4B95E6', glow: 0.45, opacity: 1, shade: 1 },
      confused: { body: '#FF9EB8', hi: '#FFDDE7', rim: '#E5668B', glow: 0.4, opacity: 1, shade: 1 },
      cantHear: { body: '#B9B3C9', hi: '#EEEBF4', rim: '#8B849E', glow: 0.22, opacity: 1, shade: 1 },
      noVoice: { body: '#6A6578', hi: '#9F9AAE', rim: '#4A4657', glow: 0.08, opacity: 0.8, shade: 0.4 },
      // Safety moments only (the Support and Emergency cards): quiet, never cheerful. Canvas "Safety moments".
      caring: { body: '#F0C4A8', hi: '#FFEEE3', rim: '#C9997B', glow: 0.18, opacity: 1, shade: 1 },
    },
    motion: {
      max: 250,
      fast: 150,
      base: 220,
      crossfade: 180,
      breathe: 3600,
      breatheSlow: 6000,
      blinkEvery: [3500, 6000],
      blink: 140,
      glance: 1200,
      glow: 1600,
      glowSlow: 3600,
      wake: 1600,
      speakCycle: 840,
      // The Done hop is ballistic: up to hopHeight dp (at full size) in hopUp ms, so g = 2h/t² ≈ 741 dp/s², and down
      // again in the same time. The landing squash then settles on the `land` spring (ζ 0.5), from an impact speed.
      hopUp: 180,
      hopHeight: 12,
      crouch: 70,
      land: { stiffness: 260, damping: 16, velocity: -3 },
      // The Confused wobble: a torsional spring (ζ 0.42) with a sideways kick in deg/s, settling on the 6° tilt.
      wobbleSpring: { stiffness: 320, damping: 15, velocity: -270 },
      // The orb lights the floor from its centre, `floor` × size above it: as it rises the pool dims (1/h²) and spreads.
      floor: 0.55,
      hands: 160,
      spring: { stiffness: 220, damping: 18 },
      tilt: { stiffness: 180, damping: 14 },
    },
  },
} as const;

export type Mood = keyof typeof theme.orb.mood;

/** A token colour at an opacity, for tinted tiles and glows. */
export function alpha(hex: string, a: number): string {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
}
