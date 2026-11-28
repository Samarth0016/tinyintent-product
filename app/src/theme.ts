// Every visual token lives here, so the re-skin after D2 (name and art direction) touches one file.
// M0 is a calm neutral placeholder, not a design decision.
export const theme = {
  color: {
    bg: '#FAF8F5',
    surface: '#FFFFFF',
    text: '#1C1B1F',
    muted: '#6B6870',
    line: '#E7E3DD',
    accent: '#4F46E5',
    onAccent: '#FFFFFF',
    ok: '#2E7D4F',
    warn: '#B3261E',
  },
  space: { xs: 4, s: 8, m: 16, l: 24, xl: 40 },
  radius: { s: 10, m: 16, pill: 999 },
  font: { hero: 32, title: 28, body: 17, small: 13, mono: 'monospace' },
  /** NFR-10: minimum touch target, dp. */
  touch: 48,
  /** The one primary button (SRS 1.1): the microphone. */
  mic: 88,
} as const;
