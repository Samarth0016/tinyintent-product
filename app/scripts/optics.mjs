// The optics behind the orb's light. scripts/make-assets.mjs evaluates these per pixel and bakes the result into the
// orb's tintable layers (a runtime shader is ruled out: no Skia, and NFR-3 keeps the CPU and GPU for the model).
// Vectors are [x, y, z]: x to the right, y down the screen, z toward the viewer. Tested in test/optics.test.mts.

export const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const scale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export function normalize(a) {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
}

/** 1. Specular highlight, Blinn-Phong: I = ks·(N·H)^n, with the halfway vector H = (L + V) / |L + V|. */
export const halfway = (L, V) => normalize(add(L, V));
export const blinnPhong = (N, L, V, n, ks = 1) => ks * Math.max(0, dot(N, halfway(L, V))) ** n;
/** Roughness α (0 mirror .. 1 matte) to a Blinn-Phong exponent, the usual Beckmann match: n = 2/α² − 2. */
export const shininess = (alpha) => 2 / (alpha * alpha) - 2;
/** Energy normalisation of a Blinn-Phong lobe, (n + 8)/(8π): a tighter lobe is brighter, not only smaller. */
export const blinnNorm = (n) => (n + 8) / (8 * Math.PI);

/** 2. Perfect reflection: R = I − 2(N·I)N, with I the incident ray from the camera toward the surface. */
export const reflect = (I, N) => add(I, scale(N, -2 * dot(N, I)));

/**
 * 3. Refraction, Snell's law n1·sin θ1 = n2·sin θ2 in vector form: T = ηI + (ηc − √(1 − η²(1 − c²)))N, with
 * c = −(N·I) and η = n1/n2. Null on total internal reflection.
 */
export function refract(I, N, eta) {
  const c = -dot(N, I);
  const k = 1 - eta * eta * (1 - c * c);
  if (k < 0) return null;
  return add(scale(I, eta), scale(N, eta * c - Math.sqrt(k)));
}

/** 4. Fresnel, Schlick: F(θ) = R0 + (1 − R0)(1 − cos θ)^5, with R0 = ((n1 − n2)/(n1 + n2))². */
export const r0 = (n1, n2) => ((n1 - n2) / (n1 + n2)) ** 2;
export const schlick = (cos, R0) => R0 + (1 - R0) * (1 - Math.min(1, Math.max(0, cos))) ** 5;

/**
 * Diffuse reflection (Lambert, N·L). `wrap` > 0 lets light reach a little past the terminator, the cheap stand-in for
 * light scattering just under a soft, jelly-like surface.
 */
export const lambert = (N, L, wrap = 0) => Math.max(0, (dot(N, L) + wrap) / (1 + wrap));

/** Beer–Lambert: the share of light left after a path of length d through a medium that absorbs σ per unit. */
export const transmittance = (sigma, d) => Math.exp(-sigma * d);

export const smoothstep = (e0, e1, x) => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};
