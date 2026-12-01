// Draws the orb layers and the stroke icons as white PNGs (tinted at runtime with Image tintColor), at @2x and @3x.
// No packages: shapes are evaluated per pixel with analytic anti-aliasing, and PNGs are written with node:zlib.
// The geometry follows the Claude Design canvas (Orb, OrbSpec and the icons drawn in Card/Home). Run from app/:
//   node scripts/make-assets.mjs
// It rewrites assets/orb/*, assets/icons/* and src/art.ts.

import { mkdirSync, writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { blinnNorm, dot, halfway, lambert, normalize, r0, reflect, refract, schlick, shininess, smoothstep, transmittance } from './optics.mjs';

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
 * Renders `fn(x, y, px) -> alpha | [alpha, white]` over a w×h dp canvas at `scale` px per dp. `px` is one pixel in dp,
 * for anti-aliasing. `white` is true (white), false (black) or a grey level 0..1: a shade layer lightens and darkens.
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
      const v = typeof white === 'number' ? Math.round(clamp(white) * 255) : white ? 255 : 0;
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

// Silhouette, tinted with the mood colour.
save(ORB, 'orb_body_mask', W + 2 * M, H + 2 * M, (x, y) => bodyMask(x, y));

// ---------- orb light ----------
// The optics in scripts/optics.mjs, evaluated per pixel here: the work a fragment shader would do, done once at build
// time (Skia and runtime shaders are ruled out, and NFR-3 keeps the CPU and GPU for the model). The light is fixed and
// the camera orthographic, so the baked layers give the pixels a shader would for the still pose. orb.tsx keeps the
// light right in motion: the key highlight stays toward the light when the body tilts, and the floor pool answers lift.
//
// The orb is a dielectric (a soft polymer or jelly, IOR 1.45): its diffuse light carries the mood colour (the tinted
// layers), its specular light stays white (the untinted ones). Layers, back to front, as orb.tsx draws them:
//   orb_body_mask   tinted body   the silhouette
//   orb_body_rim    tinted rim    where the diffuse light falls below the plain body colour (the shadow side)
//   orb_body_light  tinted hi     where it rises above it (the lit side), plus coloured light: the glow behind the orb
//                                 seen in the rim (Fresnel), the floor pool in the bottom edge, and light from behind
//                                 coming through the thinner edges (Snell + Beer–Lambert)
//   orb_body_shade  white, black  the white studio softbox reflected near the top left (Fresnel), and deep shadow
//   orb_body_spec   white         the key light's Blinn-Phong highlight, a separate image so it can stay toward the light

// The surface: a dome over the silhouette. A point is placed by how far it lies from the centre toward the edge along
// its own direction, ρ = r / r_edge(φ), at height z = D·√(1 − ρ²): a sphere stretched to the lopsided outline, so the
// normals turn smoothly from facing the viewer at the centre to grazing at the edge.
const C = (() => {
  let sx = 0;
  let sy = 0;
  let sm = 0;
  for (let y = 0; y < H + 2 * M; y += 0.5) {
    for (let x = 0; x < W + 2 * M; x += 0.5) {
      const m = bodyMask(x, y);
      sx += m * x;
      sy += m * y;
      sm += m;
    }
  }
  return [sx / sm, sy / sm];
})();
const NA = 4096;
const EDGE = new Float64Array(NA);
for (let i = 0; i < NA; i++) {
  const a = (2 * Math.PI * i) / NA;
  let lo = 0;
  let hi = W;
  for (let k = 0; k < 40; k++) {
    const mid = (lo + hi) / 2;
    if (blobSdf(C[0] - M + Math.cos(a) * mid, C[1] - M + Math.sin(a) * mid) > 0) lo = mid;
    else hi = mid;
  }
  EDGE[i] = lo;
}
function edgeAt(a) {
  const t = ((((a / (2 * Math.PI)) % 1) + 1) % 1) * NA;
  const i = Math.floor(t);
  const f = t - i;
  return EDGE[i % NA] * (1 - f) + EDGE[(i + 1) % NA] * f;
}
const DEPTH = 0.85 * (EDGE.reduce((s, r) => s + r, 0) / NA); // a little flatter than a sphere: it sits on a flat-ish base

/** The unit normal and ρ of the body's surface at canvas point (x, y). */
function bodySurface(x, y) {
  const qx = x - C[0];
  const qy = y - C[1];
  const r = Math.hypot(qx, qy);
  if (r < 1e-6) return { N: [0, 0, 1], rho: 0 };
  const a = Math.atan2(qy, qx);
  const re = edgeAt(a);
  const rho = Math.min(r / re, 0.999);
  const dre = (edgeAt(a + 1e-3) - edgeAt(a - 1e-3)) / 2e-3;
  // ρ = r / re(φ): ∂ρ/∂x = (x/r)/re − (r/re²)·re′(φ)·∂φ/∂x with ∂φ/∂x = −y/r², and ∂φ/∂y = x/r² for y.
  const rx = qx / r / re + (r / (re * re)) * dre * (qy / (r * r));
  const ry = qy / r / re - (r / (re * re)) * dre * (qx / (r * r));
  const dz = (-DEPTH * rho) / Math.sqrt(1 - rho * rho); // ∂z/∂ρ
  return { N: normalize([-dz * rx, -dz * ry, 1]), rho };
}

const V = [0, 0, 1]; // orthographic camera
const I = [0, 0, -1]; // incident ray, from the camera to the surface
const IOR = 1.45;
const R0 = r0(1, IOR); // ≈ 0.034: a dielectric reflects about 3% head-on, nearly all of it at grazing angles
const ETA = 1 / IOR;
const KEY = normalize([-0.55, -0.78, 0.3]); // a large softbox high on the top left: the shine, and most of the light
const FILL = normalize([-0.1, -0.15, 1]); // a soft fill from the camera side, diffuse only
const DOWN = normalize([0, 1, 0.25]); // toward the glowing floor pool: bounce light
const LIGHT = {
  ambient: 0.2, // diffuse irradiance terms: 1 is the plain body colour
  fill: 0.45,
  key: 0.8,
  bounce: 0.22,
  keySpec: 3.0, // the key light seen in the clear coat (Blinn-Phong)
  softbox: 14, // its radiance as a reflected area light: high, as real lights are, so even a 3% reflection shows
  glow: 0.85, // the orb's own glow behind it, seen in the rim (coloured)
  pool: 0.6, // the floor pool below it (coloured)
  back: 7, // light behind the orb coming through the body (coloured)
};
const WRAP = 0.4; // diffuse light reaching past the terminator: scattering under a soft surface
const COAT = 0.11; // roughness of the clear coat: the tight highlight (n = 2/α² − 2 ≈ 163)
const BASE = 0.32; // roughness of the layer under it: the broad sheen (n ≈ 18)
const SIGMA = 2.2; // absorption per dome radius (Beer–Lambert)
const L_RIM = 0.62; // the diffuse levels where the rim and hi tints sit: their luminance over the body colour's
const L_HI = 1.45;

/** What the surface sees in direction R: the softbox (white), the orb's glow behind and the floor pool (coloured). */
function environment(R) {
  const box = smoothstep(Math.cos(0.5), Math.cos(0.28), dot(R, KEY)); // about 30° across, its edge softened by roughness
  const behind = clamp(-R[2] * 1.3);
  const floor = smoothstep(0.35, 0.85, R[1]) * clamp(1 - Math.abs(R[0]) * 1.2);
  return { white: LIGHT.softbox * box + 0.02, tint: LIGHT.glow * behind + LIGHT.pool * floor };
}

/** The light leaving a surface point with normal N toward the camera, split the way the layers carry it. */
function shadeAt(N) {
  const F = schlick(dot(N, V), R0);
  // Diffuse: what isn't reflected (1 − F) enters, scatters and comes back out in the body colour.
  const Ld =
    (1 - F) *
    (LIGHT.ambient + LIGHT.fill * lambert(N, FILL) + LIGHT.key * lambert(N, KEY, WRAP) + LIGHT.bounce * lambert(N, DOWN));
  // Specular of the key light: Blinn-Phong, energy normalised, a tight clear-coat lobe over a broad one.
  const Hv = halfway(KEY, V);
  const nh = Math.max(0, dot(N, Hv));
  const n1 = shininess(COAT);
  const n2 = shininess(BASE);
  const lobes = 0.6 * blinnNorm(n1) * nh ** n1 + 0.4 * blinnNorm(n2) * nh ** n2;
  const spec = LIGHT.keySpec * schlick(dot(V, Hv), R0) * Math.max(0, dot(N, KEY)) * lobes;
  // Reflection of the surroundings, R = I − 2(N·I)N, weighted by Fresnel.
  const env = environment(reflect(I, N));
  // Translucency: refract into the body (Snell), absorb along the chord of length 2·cos θt (Beer–Lambert).
  const T = refract(I, N, ETA);
  const through = T ? (1 - F) * transmittance(SIGMA, -2 * dot(T, N)) * LIGHT.back : 0;
  return { Ld, spec, white: F * env.white, tint: F * env.tint + through };
}

function bodyLight(x, y) {
  const m = bodyMask(x, y);
  if (!m) return null;
  const { N, rho } = bodySurface(x, y);
  return { m, rho, ...shadeAt(N) };
}
const rimAt = (s) => clamp((1 - s.Ld) / (1 - L_RIM));
const litAt = (s) => clamp(clamp((s.Ld - 1) / (L_HI - 1)) + s.tint);
/**
 * White and black in one layer as a grey: lighten by `white`, then darken by `black`. The deep shadow only darkens
 * diffuse light: where the surface reflects (the coloured rim), the reflection sits on top, so the shadow gives way.
 */
function shadeOf(s) {
  const white = clamp(s.white);
  const black = s.Ld < L_RIM ? 0.9 * clamp((L_RIM - s.Ld) / L_RIM) * (1 - clamp(s.tint)) : 0;
  const a = clamp(white + black);
  return { a, grey: a ? white / (white + black) : 1 };
}
// The highlight fades out before the edge: it turns apart from the body, and must never show past the silhouette.
const specAt = (x, y) => {
  const s = bodyLight(x, y);
  return s ? s.m * clamp(s.spec) * smoothstep(0.92, 0.78, s.rho) : 0;
};

save(ORB, 'orb_body_rim', W + 2 * M, H + 2 * M, (x, y) => {
  const s = bodyLight(x, y);
  return s ? s.m * rimAt(s) : 0;
});
save(ORB, 'orb_body_light', W + 2 * M, H + 2 * M, (x, y) => {
  const s = bodyLight(x, y);
  return s ? s.m * litAt(s) : 0;
});
save(ORB, 'orb_body_shade', W + 2 * M, H + 2 * M, (x, y) => {
  const s = bodyLight(x, y);
  if (!s) return 0;
  const { a, grey } = shadeOf(s);
  return [s.m * a, grey];
});
// The highlight's image covers only where it shows; ORB_SPEC (src/art.ts) places it in the body canvas.
const SPEC = (() => {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (let y = 0; y < H + 2 * M; y += 0.5) {
    for (let x = 0; x < W + 2 * M; x += 0.5) {
      if (specAt(x, y) > 1 / 512) {
        x0 = Math.min(x0, x);
        y0 = Math.min(y0, y);
        x1 = Math.max(x1, x);
        y1 = Math.max(y1, y);
      }
    }
  }
  const x = Math.max(0, Math.floor(x0) - 2);
  const y = Math.max(0, Math.floor(y0) - 2);
  return { x, y, w: Math.min(W + 2 * M, Math.ceil(x1) + 3) - x, h: Math.min(H + 2 * M, Math.ceil(y1) + 3) - y };
})();
save(ORB, 'orb_body_spec', SPEC.w, SPEC.h, (x, y) => specAt(x + SPEC.x, y + SPEC.y));

// Glow: light scattered in the air around a bright body. Its falloff is 1/(1 + (r/r0)²), the inverse-square law
// softened near the source, cut to zero at the image edge. @2x only: soft images upscale invisibly.
const glowI = (r) => 1 / (1 + (r / 0.5) ** 2);
save(ORB, 'orb_glow', 360, 360, (x, y) => {
  const r = Math.hypot(x - 180, y - 180) / 180;
  return r >= 1 ? 0 : (glowI(r) - glowI(1)) / (1 - glowI(1));
}, { scales: [2], dither: true });

// Floor pool: the orb lighting the floor below it. Irradiance from a source at height h falls off as cos θ / d², which
// along the floor is E(x)/E(0) = 1/(1 + (x/h)²)^1.5. The 5:1 ellipse is that disc seen at a low angle. orb.tsx dims
// and spreads it as the body rises (E(0) ∝ 1/h², width ∝ h). Also the cheeks' blush.
const POOL_H = 0.42;
const poolE = (r) => (1 + (r / POOL_H) ** 2) ** -1.5;
save(ORB, 'orb_pool', 180, 36, (x, y) => {
  const r = Math.hypot((x - 90) / 90, (y - 18) / 18);
  return r >= 1 ? 0 : (poolE(r) - poolE(1)) / (1 - poolE(1));
}, { scales: [2], dither: true });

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
// Hands: small domes over their ellipses, lit like the body. They have only a tinted silhouette, so their light is
// baked into this shade as white (lit side, highlight, reflections) and black (shadow side), plus the cast shadow.
save(ORB, 'orb_hand_shade', 48, 62, (x, y) => {
  const d = handD(x, y);
  if (d < 0) return [0.25 * phi(ellDist(x - HX, y - HY - 3, HA, HB) / 3.75), false]; // drop shadow 0 3 7.5 rgba(0,0,0,.25)
  const m = clamp(d / 0.8 + 0.5);
  const rho = Math.min(Math.hypot((x - HX) / HA, (y - HY) / HB), 0.999);
  const s = Math.sqrt(1 - rho * rho);
  const D = 0.8 * HA; // z = D·√(1 − ρ²) over the ellipse
  const l = shadeAt(normalize([(D * (x - HX)) / (HA * HA * s), (D * (y - HY)) / (HB * HB * s), 1]));
  const white = clamp(0.6 * clamp((l.Ld - 1) / (L_HI - 1)) + l.spec + l.white + 0.3 * l.tint);
  const black = 0.35 * clamp((1 - l.Ld) / (1 - L_RIM));
  return [m * clamp(white + black), white + black ? white / (white + black) : 1];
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

const orbNames = [
  'orb_body_mask',
  'orb_body_rim',
  'orb_body_light',
  'orb_body_shade',
  'orb_body_spec',
  'orb_glow',
  'orb_pool',
  'orb_ring',
  'orb_hand',
  'orb_hand_shade',
  'orb_eye_arc',
];
const camel = (s) => s.replace(/^orb_/, '').replace(/_(\w)/g, (_, c) => c.toUpperCase());
const ts = [
  '// Generated by scripts/make-assets.mjs. Do not edit by hand: change the script and run it again.',
  '/* eslint-disable */',
  '',
  'export const ORB_ART = {',
  ...orbNames.map((n) => `  ${camel(n)}: require('../assets/orb/${n}.png'),`),
  '} as const;',
  '',
  '/** Where orb_body_spec sits in the 184 × 166 dp body canvas (the body box starts at 2, 2). */',
  `export const ORB_SPEC = { x: ${SPEC.x}, y: ${SPEC.y}, w: ${SPEC.w}, h: ${SPEC.h} } as const;`,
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

// ---------- preview (for tuning the light) ----------
// node scripts/make-assets.mjs --preview <dir>: draws the orb as orb.tsx composites it (glow, pool, body layers,
// highlight and a plain face) over the background at 2x, one PNG per mood, plus a tilted one showing the highlight
// staying toward the light. Colours mirror theme.ts.
const PREVIEW = {
  idle: { body: '#FFB38A', hi: '#FFE3D2', rim: '#EE8A5C', glow: 0.42, eyes: 'pill', smile: true },
  thinking: { body: '#A99BFF', hi: '#E4DEFF', rim: '#7663EC', glow: 0.42, eyes: 'pill' },
  listening: { body: '#7FE3BE', hi: '#D6FFEF', rim: '#3DB98E', glow: 0.55, eyes: 'pill' },
  done: { body: '#FFD66E', hi: '#FFF3CC', rim: '#EBAA2E', glow: 0.55, eyes: 'pill', smile: true },
  caring: { body: '#F0C4A8', hi: '#FFEEE3', rim: '#C9997B', glow: 0.18, eyes: 'soft' },
  asking: { body: '#8CC8FF', hi: '#DDEFFF', rim: '#4B95E6', glow: 0.45, eyes: 'pill', tilt: -9 },
};
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
function previewOrb(p, S = 152, scale = 2) {
  const box = Math.round(S * 1.6);
  const Hb = S * 0.9;
  const bx = (box - S) / 2;
  const by = (box - Hb) / 2;
  const G = S * 2.3;
  const PW = S * 1.15;
  const PH = S * 0.22;
  const poolTop = by + Hb - S * 0.04;
  const [body, hi, rim] = [rgb(p.body), rgb(p.hi), rgb(p.rim)];
  const ink = rgb('#1B1420');
  const tilt = ((p.tilt ?? 0) * Math.PI) / 180;
  const n = Math.round(box * scale);
  const out = new Uint8Array(n * n * 4);
  const over = (c, col, a) => {
    for (let i = 0; i < 3; i++) c[i] = c[i] * (1 - a) + col[i] * a;
  };
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const X = (i + 0.5) / scale;
      const Y = (j + 0.5) / scale;
      const c = rgb('#0D0C11');
      const gr = Math.hypot(X - box / 2, Y - box / 2) / (G / 2);
      if (gr < 1) over(c, body, p.glow * (glowI(gr) - glowI(1)) / (1 - glowI(1)));
      const pr = Math.hypot((X - box / 2) / (PW / 2), (Y - poolTop - PH / 2) / (PH / 2));
      if (pr < 1) over(c, body, p.glow * 0.7 * (poolE(pr) - poolE(1)) / (1 - poolE(1)));
      // the body rotates about its centre; the highlight does not (the light stays where it is)
      const ox = bx + S / 2;
      const oy = by + Hb / 2;
      const rx = Math.cos(-tilt) * (X - ox) - Math.sin(-tilt) * (Y - oy) + ox;
      const ry = Math.sin(-tilt) * (X - ox) + Math.cos(-tilt) * (Y - oy) + oy;
      const toCanvas = (x, y) => [((x - bx) * W) / S + M, ((y - by) * H) / Hb + M];
      const [cx, cy] = toCanvas(rx, ry);
      const s = bodyLight(cx, cy);
      if (s) {
        over(c, body, s.m);
        over(c, rim, s.m * rimAt(s));
        over(c, hi, s.m * litAt(s));
        const sh = shadeOf(s);
        over(c, [sh.grey, sh.grey, sh.grey], s.m * sh.a);
        // face, in body-box units
        const fx = rx - bx;
        const fy = ry - by;
        const eyeH = p.eyes === 'soft' ? S * 0.115 : S * 0.14;
        const eyeY = Hb * 0.44 - (p.eyes === 'soft' ? S * 0.012 : 0);
        for (const ex of [S / 2 - S * 0.155, S / 2 + S * 0.155]) {
          const d = Math.hypot((fx - ex) / (S * 0.0425), (fy - eyeY) / (eyeH / 2));
          over(c, ink, clamp((1 - d) * 6));
        }
        if (p.smile) {
          const mr = Math.hypot(fx - S / 2, fy - Hb * 0.66 + S * 0.03);
          const t = Math.max(3, S * 0.032);
          if (fy > Hb * 0.66 - S * 0.03) over(c, ink, clamp((t / 2 - Math.abs(mr - S * 0.06 + t / 2)) * scale));
        }
      }
      const [qx, qy] = toCanvas(X, Y);
      if (qx >= SPEC.x && qx < SPEC.x + SPEC.w && qy >= SPEC.y && qy < SPEC.y + SPEC.h) over(c, [1, 1, 1], specAt(qx, qy));
      const k = (j * n + i) * 4;
      out[k] = Math.round(clamp(c[0]) * 255);
      out[k + 1] = Math.round(clamp(c[1]) * 255);
      out[k + 2] = Math.round(clamp(c[2]) * 255);
      out[k + 3] = 255;
    }
  }
  return png(n, n, out);
}
if (process.argv[2] === '--preview') {
  const dir = process.argv[3] ?? 'orb-preview';
  mkdirSync(dir, { recursive: true });
  for (const [mood, p] of Object.entries(PREVIEW)) writeFileSync(`${dir}/orb-${mood}.png`, previewOrb(p));
  console.log(`Wrote ${Object.keys(PREVIEW).length} previews to ${dir}.`);
}
