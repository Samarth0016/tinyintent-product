// Draws the orb layers and the stroke icons as white PNGs (tinted at runtime with Image tintColor), at @2x and @3x.
// No packages: shapes are evaluated per pixel with analytic anti-aliasing, and PNGs are written with node:zlib.
// The geometry follows the Claude Design canvas (Orb, OrbSpec and the icons drawn in Card/Home). Run from app/:
//   node scripts/make-assets.mjs
// It rewrites assets/orb/*, assets/icons/* and src/art.ts.

import { mkdirSync, writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

// ---------- PNG ----------

const CRC = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC[(c ^ b) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
function png(w, h, px /* Uint8Array RGBA */) {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0;
    Buffer.from(px.buffer, y * w * 4, w * 4).copy(raw, y * (w * 4 + 1) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// ---------- helpers ----------

const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
// Abramowitz–Stegun erf, enough for a blur falloff.
function erf(x) {
  const s = Math.sign(x);
  x = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * x);
  const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
  return s * y;
}
const phi = (z) => 0.5 * (1 + erf(z / Math.SQRT2));
// Deterministic dither of about half a step, so soft glows don't band on AMOLED.
let seed = 7;
const noise = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff - 0.5) / 255;

/**
 * Renders `fn(x, y, px) -> [alpha, white?]` over a w×h dp canvas at `scale` px per dp. `px` is one pixel in dp, for
 * anti-aliasing. `white` false draws black (only the hand's cast shadow uses it).
 */
function raster(wDp, hDp, scale, fn, dither = false) {
  const w = Math.round(wDp * scale);
  const h = Math.round(hDp * scale);
  const out = new Uint8Array(w * h * 4);
  const px = 1 / scale;
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      const r = fn((i + 0.5) / scale, (j + 0.5) / scale, px);
      const [a, white] = Array.isArray(r) ? r : [r, true];
      const k = (j * w + i) * 4;
      const v = white ? 255 : 0;
      out[k] = out[k + 1] = out[k + 2] = v;
      out[k + 3] = Math.round(clamp(a + (dither && a > 0 ? noise() : 0)) * 255);
    }
  }
  return png(w, h, out);
}

function save(dir, name, wDp, hDp, fn, { scales = [2, 3], dither = false } = {}) {
  mkdirSync(dir, { recursive: true });
  for (const s of scales) writeFileSync(`${dir}/${name}@${s}x.png`, raster(wDp, hDp, s, fn, dither));
}

// ---------- orb ----------
// Body box W×H with H = 0.9 W, drawn in a 184×166 dp canvas with a 2 dp margin (OrbSpec: 184 × 166).

const ORB = 'assets/orb';
const M = 2;
const W = 180;
const H = 162;

// CSS border-radius: 52% 48% 47% 53% / 58% 56% 44% 42% (Orb.dc.html, the idle shape).
const corners = [
  { cx: 0.52 * W, cy: 0.58 * H, a: 0.52 * W, b: 0.58 * H, in: (x, y) => x < 0.52 * W && y < 0.58 * H },
  { cx: 0.52 * W, cy: 0.56 * H, a: 0.48 * W, b: 0.56 * H, in: (x, y) => x >= 0.52 * W && y < 0.56 * H },
  { cx: 0.53 * W, cy: 0.56 * H, a: 0.47 * W, b: 0.44 * H, in: (x, y) => x >= 0.53 * W && y >= 0.56 * H },
  { cx: 0.53 * W, cy: 0.58 * H, a: 0.53 * W, b: 0.42 * H, in: (x, y) => x < 0.53 * W && y >= 0.58 * H },
];
/** Approximate signed distance to an ellipse, positive inside. */
function ellDist(dx, dy, a, b) {
  const u = dx / a;
  const v = dy / b;
  const q = Math.hypot(u, v);
  if (q < 1e-6) return Math.min(a, b);
  const g = Math.hypot(u / a, v / b) / q;
  return (1 - q) / g;
}
function blobSdf(x, y) {
  let best = Infinity;
  for (const c of corners) if (c.in(x, y)) best = Math.min(best, ellDist(x - c.cx, y - c.cy, c.a, c.b));
  return best === Infinity ? 0.3 * H : best; // the sliver between corner regions is deep inside
}
const bodyMask = (x, y) => clamp(blobSdf(x - M, y - M) / 1 + 0.5); // soft 1 dp edge
// radial-gradient(120% 115% at 34% 26%, hi 0%, c 46%, rim 100%)
const gradT = (x, y) => Math.hypot((x - M - 0.34 * W) / (1.2 * W), (y - M - 0.26 * H) / (1.15 * H));

// Silhouette, tinted with the mood colour.
save(ORB, 'orb_body_mask', W + 2 * M, H + 2 * M, (x, y) => bodyMask(x, y));

// Rim: the gradient's outer half plus `inset 0 -5%S 12%S rgba(rim, .55)`, tinted with the mood's rim colour.
save(ORB, 'orb_body_rim', W + 2 * M, H + 2 * M, (x, y) => {
  const m = bodyMask(x, y);
  if (!m) return 0;
  const grad = clamp((gradT(x, y) - 0.46) / 0.54);
  const inset = phi(-blobSdf(x - M, y - M + 0.05 * W) / (0.06 * W));
  return m * (1 - (1 - grad) * (1 - 0.55 * inset));
});

// Shade, not tinted: the highlight (white toward hi) and the sheen.
save(ORB, 'orb_body_shade', W + 2 * M, H + 2 * M, (x, y) => {
  const m = bodyMask(x, y);
  if (!m) return 0;
  const hi = 0.62 * clamp(1 - gradT(x, y) / 0.46);
  // Sheen: left .17S, top .1H, .3S × .15S, rotate(-18deg), radial white .7 → 0 at 70%.
  const cx = M + 0.32 * W;
  const cy = M + 0.1 * H + 0.075 * W;
  const r = (18 * Math.PI) / 180;
  const dx = x - cx;
  const dy = y - cy;
  const u = dx * Math.cos(r) - dy * Math.sin(r);
  const v = dx * Math.sin(r) + dy * Math.cos(r);
  const e = Math.hypot(u / (0.15 * W), v / (0.075 * W)) / Math.SQRT2;
  const sheen = 0.7 * clamp(1 - e / 0.7);
  return m * (1 - (1 - hi) * (1 - sheen));
});

// Glow: radial-gradient(circle, c·g 0%, c·g·.45 32%, transparent 66%) in a 2.3S circle; the stops are fractions of the
// farthest-corner radius (√2 × half the box). @2x only: soft images upscale invisibly.
save(
  ORB,
  'orb_glow',
  360,
  360,
  (x, y) => {
    const r = Math.hypot(x - 180, y - 180) / 180;
    const s1 = 0.32 * Math.SQRT2;
    const s2 = 0.66 * Math.SQRT2;
    if (r < s1) return 1 - (1 - 0.45) * (r / s1);
    return 0.45 * clamp(1 - (r - s1) / (s2 - s1));
  },
  { scales: [2], dither: true },
);

// Floor pool: radial-gradient(ellipse at center, c 0%, transparent 70%). Also the cheeks' blush.
save(ORB, 'orb_pool', 180, 36, (x, y) => clamp(1 - Math.hypot((x - 90) / 90, (y - 18) / 18) / Math.SQRT2 / 0.7), {
  scales: [2],
  dither: true,
});

// Listening ring: 1.6% of its diameter, at the edge (3 dp at the full 152 dp orb).
save(ORB, 'orb_ring', 200, 200, (x, y, px) => {
  const r = Math.hypot(x - 100, y - 100);
  const half = 1.6;
  return clamp((half - Math.abs(r - (100 - half - 0.5))) / Math.max(px, 0.6) + 0.5);
});

// Hands (Can't hear): an ellipse 33 × 45 in a 48 × 62 canvas, room for the cast shadow below it.
const HX = 24;
const HY = 29;
const HA = 16.5;
const HB = 22.5;
const handD = (x, y) => ellDist(x - HX, y - HY, HA, HB);
save(ORB, 'orb_hand', 48, 62, (x, y) => clamp(handD(x, y) / 0.8 + 0.5));
save(ORB, 'orb_hand_shade', 48, 62, (x, y) => {
  const d = handD(x, y);
  if (d < 0) return [0.25 * phi(ellDist(x - HX, y - HY - 3, HA, HB) / 3.75), false]; // drop shadow 0 3 7.5 rgba(0,0,0,.25)
  // radial-gradient(110% 100% at 40% 30%, hi 0%, c 55%, rim 100%) as white over / black over.
  const t = Math.hypot((x - (HX - HA) - 0.4 * 2 * HA) / (1.1 * 2 * HA), (y - (HY - HB) - 0.3 * 2 * HB) / (2 * HB));
  const m = clamp(d / 0.8 + 0.5);
  if (t < 0.55) return [m * 0.6 * (1 - t / 0.55), true];
  return [m * 0.3 * clamp((t - 0.55) / 0.45), false];
});

// Eye and mouth arc: CSS arcDown, a w × w/2 box with a border of .267 w and the bottom corners fully round.
// Smile and closed eyes as drawn; rotate 180° for happy eyes.
save(ORB, 'orb_eye_arc', 20, 10, (x, y, px) => {
  const r = Math.hypot(x - 10, y);
  const outer = 9.85;
  const inner = outer - 5.33;
  return clamp(Math.min(outer - r, r - inner) / px + 0.5);
});

// ---------- icons ----------
// 24-unit stroke icons from the design (round caps and joins), drawn as the union of capsules around each segment.

const ICONS = {
  timer: { c: [[12, 13, 8]], d: ['M12 9v4l2.5 2.5M9 2h6'] },
  alarm: { c: [[12, 13, 8]], d: ['M12 9v4l2 2M5 3 2 6M19 3l3 3'] },
  calendar: { r: [[3, 5, 18, 16, 3]], d: ['M8 3v4M16 3v4M3 10h18'] },
  message: { d: ['M5 5h14a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H10l-5 4V6a1 1 0 0 1 0-1z'] },
  phone: { d: ['M5 3h3l2 5-2.5 1.5a11 11 0 0 0 7 7L16 14l5 2v3a2 2 0 0 1-2 2A16 16 0 0 1 3 5a2 2 0 0 1 2-2z'] },
  play: { c: [[12, 12, 9]], d: ['M10 8.5v7l6-3.5z'] },
  apps: { r: [[4, 4, 6, 6, 1.5], [14, 4, 6, 6, 1.5], [4, 14, 6, 6, 1.5], [14, 14, 6, 6, 1.5]] },
  flashlight: { d: ['M7 3h10v4l-2 4v10H9V11L7 7z', 'M12 14v2'] },
  volume: { d: ['M4 9v6h4l5 4V5L8 9z', 'M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12'] },
  speaker: { d: ['M4 9v6h4l5 4V5L8 9z', 'M16.5 8.5a5 5 0 0 1 0 7'] },
  sliders: { c: [[16, 7, 2], [10, 17, 2]], d: ['M4 7h10M18 7h2M4 17h4M12 17h8'] },
  search: { c: [[11, 11, 7]], d: ['m20 20-4-4'] },
  navigate: { d: ['M12 3 19 20 12 16.5 5 20z'] },
  note: { d: ['M6 3h9l4 4v14H6z', 'M9.5 12h6M9.5 16h4'] },
  person: { c: [[12, 8, 4]], d: ['M4 21a8 8 0 0 1 16 0'] },
  heart: { d: ['M12 21 L3.5 12.5 A5.6 5.6 0 0 1 12 5.5 A5.6 5.6 0 0 1 20.5 12.5 Z'] }, // plan 8.7: the support card
  dots: { c: [[12, 12, 9]], d: ['M8 12h.01M12 12h.01M16 12h.01'] },
  info: { c: [[12, 12, 9]], d: ['M12 11v6M12 7.5h.01'] },
  check: { w: 2.5, d: ['m5 12 4.5 4.5L19 7'] },
  arrowRight: { d: ['M5 12h14M13 6l6 6-6 6'] },
  go: { w: 2.4, d: ['M5 12h14M13 6l6 6-6 6'] },
  arrowDown: { d: ['M12 5v14M5 12l7 7 7-7'] },
  chevronRight: { d: ['m9 5 7 7-7 7'] },
  back: { d: ['m15 5-7 7 7 7'] },
  clock: { c: [[12, 12, 9]], d: ['M12 7v5l3 2'] },
  mic: { r: [[9, 3, 6, 11, 3]], d: ['M5 11a7 7 0 0 0 14 0M12 18v3'] },
  micOff: { r: [[9, 3, 6, 11, 3]], d: ['M5 11a7 7 0 0 0 14 0M12 18v3M3 3l18 18'] },
  download: { d: ['M12 4v11M7 10l5 5 5-5M5 20h14'] },
  box: { d: ['M12 3 20 7.5v9L12 21 4 16.5v-9z', 'M4 7.5 12 12l8-4.5M12 12v9'] },
  device: { w: 2.2, r: [[6.5, 2.5, 11, 19, 2.5]], d: ['M11 18h2'] },
  private: { r: [[6.5, 2.5, 11, 19, 2.5], [9.5, 11, 5, 4, 1]], d: ['M10.5 11V9.8a1.5 1.5 0 0 1 3 0V11'] },
  share: { d: ['M12 3v12M7 8l5-5 5 5M5 14v5a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-5'] },
  trash: { d: ['M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13'] },
};

/** SVG arc (endpoint form) to points, per SVG 1.1 F.6.5. */
function arcPoints(x1, y1, rx, ry, rot, large, sweep, x2, y2) {
  if (!rx || !ry) return [[x2, y2]];
  const p = (rot * Math.PI) / 180;
  const cs = Math.cos(p);
  const sn = Math.sin(p);
  const dx = (x1 - x2) / 2;
  const dy = (y1 - y2) / 2;
  const x1p = cs * dx + sn * dy;
  const y1p = -sn * dx + cs * dy;
  rx = Math.abs(rx);
  ry = Math.abs(ry);
  const lam = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
  if (lam > 1) {
    rx *= Math.sqrt(lam);
    ry *= Math.sqrt(lam);
  }
  const num = rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p;
  const den = rx * rx * y1p * y1p + ry * ry * x1p * x1p;
  let k = Math.sqrt(Math.max(0, num / den));
  if (large === sweep) k = -k;
  const cxp = (k * rx * y1p) / ry;
  const cyp = (-k * ry * x1p) / rx;
  const cx = cs * cxp - sn * cyp + (x1 + x2) / 2;
  const cy = sn * cxp + cs * cyp + (y1 + y2) / 2;
  const ang = (ux, uy, vx, vy) => Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
  const t1 = ang(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry);
  let dt = ang((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry);
  if (!sweep && dt > 0) dt -= 2 * Math.PI;
  else if (sweep && dt < 0) dt += 2 * Math.PI;
  const n = Math.max(4, Math.ceil(Math.abs(dt) / (Math.PI / 24)));
  const pts = [];
  for (let i = 1; i <= n; i++) {
    const t = t1 + (dt * i) / n;
    pts.push([cs * rx * Math.cos(t) - sn * ry * Math.sin(t) + cx, sn * rx * Math.cos(t) + cs * ry * Math.sin(t) + cy]);
  }
  return pts;
}

/** The subset of SVG path data the icons use (M L H V A Z, absolute and relative) to polylines. */
function pathToPolylines(d) {
  const tok = d.match(/[MmLlHhVvAaZz]|-?(?:\d+\.?\d*|\.\d+)/g);
  const lines = [];
  let cur = null;
  let x = 0;
  let y = 0;
  let sx = 0;
  let sy = 0;
  let cmd = '';
  let i = 0;
  const num = () => parseFloat(tok[i++]);
  while (i < tok.length) {
    if (/[A-Za-z]/.test(tok[i])) cmd = tok[i++];
    const rel = cmd === cmd.toLowerCase();
    switch (cmd.toUpperCase()) {
      case 'M': {
        const nx = num() + (rel ? x : 0);
        const ny = num() + (rel ? y : 0);
        x = sx = nx;
        y = sy = ny;
        cur = [[x, y]];
        lines.push(cur);
        cmd = rel ? 'l' : 'L'; // further pairs are line-tos
        break;
      }
      case 'L':
        x = num() + (rel ? x : 0);
        y = num() + (rel ? y : 0);
        cur.push([x, y]);
        break;
      case 'H':
        x = num() + (rel ? x : 0);
        cur.push([x, y]);
        break;
      case 'V':
        y = num() + (rel ? y : 0);
        cur.push([x, y]);
        break;
      case 'A': {
        const [rx, ry, rot, large, sweep] = [num(), num(), num(), num(), num()];
        const nx = num() + (rel ? x : 0);
        const ny = num() + (rel ? y : 0);
        cur.push(...arcPoints(x, y, rx, ry, rot, large, sweep, nx, ny));
        x = nx;
        y = ny;
        break;
      }
      case 'Z':
        cur.push([sx, sy]);
        x = sx;
        y = sy;
        break;
      default:
        throw new Error(`Unsupported path command ${cmd}`);
    }
  }
  return lines;
}

function circlePolyline(cx, cy, r) {
  const n = 64;
  return Array.from({ length: n + 1 }, (_, k) => [cx + r * Math.cos((2 * Math.PI * k) / n), cy + r * Math.sin((2 * Math.PI * k) / n)]);
}
function rectPolyline(x, y, w, h, rx) {
  const r = Math.min(rx, w / 2, h / 2);
  return pathToPolylines(
    `M${x + r} ${y}H${x + w - r}A${r} ${r} 0 0 1 ${x + w} ${y + r}V${y + h - r}A${r} ${r} 0 0 1 ${x + w - r} ${y + h}` +
      `H${x + r}A${r} ${r} 0 0 1 ${x} ${y + h - r}V${y + r}A${r} ${r} 0 0 1 ${x + r} ${y}Z`,
  )[0];
}

function segDist(px, py, ax, ay, bx, by) {
  const vx = bx - ax;
  const vy = by - ay;
  const len = vx * vx + vy * vy;
  const t = len ? clamp(((px - ax) * vx + (py - ay) * vy) / len) : 0;
  return Math.hypot(px - ax - t * vx, py - ay - t * vy);
}

const ICON_DIR = 'assets/icons';
for (const [name, ic] of Object.entries(ICONS)) {
  const polys = [
    ...(ic.d ?? []).flatMap(pathToPolylines),
    ...(ic.c ?? []).map(([cx, cy, r]) => circlePolyline(cx, cy, r)),
    ...(ic.r ?? []).map(([x, y, w, h, rx]) => rectPolyline(x, y, w, h, rx)),
  ];
  const segs = polys.flatMap((p) => (p.length === 1 ? [[...p[0], ...p[0]]] : p.slice(1).map((q, k) => [...p[k], ...q])));
  const half = (ic.w ?? 2) / 2;
  save(ICON_DIR, name, 24, 24, (x, y, px) => {
    let d = Infinity;
    for (const s of segs) d = Math.min(d, segDist(x, y, s[0], s[1], s[2], s[3]));
    return clamp((half - d) / px + 0.5);
  });
}

// ---------- src/art.ts ----------

const orbNames = ['orb_body_mask', 'orb_body_rim', 'orb_body_shade', 'orb_glow', 'orb_pool', 'orb_ring', 'orb_hand', 'orb_hand_shade', 'orb_eye_arc'];
const camel = (s) => s.replace(/^orb_/, '').replace(/_(\w)/g, (_, c) => c.toUpperCase());
const ts = [
  '// Generated by scripts/make-assets.mjs. Do not edit by hand: change the script and run it again.',
  '/* eslint-disable */',
  '',
  'export const ORB_ART = {',
  ...orbNames.map((n) => `  ${camel(n)}: require('../assets/orb/${n}.png'),`),
  '} as const;',
  '',
  'export const ICON_ART = {',
  ...Object.keys(ICONS).map((n) => `  ${n}: require('../assets/icons/${n}.png'),`),
  '} as const;',
  '',
  'export type IconName = keyof typeof ICON_ART;',
  '',
];
writeFileSync('src/art.ts', ts.join('\n'));
console.log(`Wrote ${orbNames.length} orb layers and ${Object.keys(ICONS).length} icons.`);
