// The optics the orb's light is baked from (scripts/optics.mjs). Run: node test/optics.test.mts
import { blinnPhong, dot, halfway, normalize, r0, reflect, refract, schlick, shininess, transmittance } from '../scripts/optics.mjs';

const check = (label: string, ok: boolean, got?: unknown) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}${ok ? '' : ` -> ${JSON.stringify(got)}`}`);
  if (!ok) process.exitCode = 1;
};
const near = (a: number, b: number, eps = 1e-9) => Math.abs(a - b) < eps;
const len = (v: number[]) => Math.hypot(v[0], v[1], v[2]);
const cross = (a: number[], b: number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

// Fresnel (Schlick)
check('R0 for air to glass (1.5) is 4%', near(r0(1, 1.5), 0.04));
check('R0 for air to the orb (1.45) is about 3.4%', near(r0(1, 1.45), 0.0337, 1e-4), r0(1, 1.45));
check('head-on, Fresnel is R0', near(schlick(1, 0.04), 0.04));
check('at grazing, Fresnel is 1', near(schlick(0, 0.04), 1));
check('Fresnel rises toward the edge', schlick(0.2, 0.04) > schlick(0.8, 0.04));

// Reflection: angle in equals angle out, length kept
const N = normalize([0.3, -0.4, 0.86]);
const I = normalize([0.1, 0.05, -1]);
const R = reflect(I, N);
check('reflection keeps the length', near(len(R), 1, 1e-12), len(R));
check('angle of incidence equals angle of reflection', near(dot(R, N), -dot(I, N), 1e-12));
check('the reflected ray leaves the surface', dot(R, N) > 0);

// Refraction (Snell): unit length, bends toward the normal going into a denser medium, n1 sin θ1 = n2 sin θ2
const eta = 1 / 1.45;
const T = refract(I, N, eta)!;
const sin1 = len(cross(I, N));
const sin2 = len(cross(T, N));
check('the refracted ray has unit length', near(len(T), 1, 1e-12), len(T));
check("Snell's law: sin θ1 = 1.45 · sin θ2", near(sin1, 1.45 * sin2, 1e-12), [sin1, sin2]);
check('the refracted ray goes into the surface', dot(T, N) < 0);
check('head-on, light goes straight through', near(refract([0, 0, -1], [0, 0, 1], eta)![2], -1, 1e-12));
const grazingOut = refract(normalize([1, 0, -0.05]), [0, 0, -1], 1.45);
check('from inside at a grazing angle: total internal reflection', grazingOut === null, grazingOut);

// Blinn-Phong
const L = normalize([-0.5, -0.7, 0.5]);
const V = [0, 0, 1];
check('the highlight peaks at ks when N is the halfway vector', near(blinnPhong(halfway(L, V), L, V, 40, 0.8), 0.8, 1e-12));
check('a higher exponent gives a tighter highlight', blinnPhong(N, L, V, 120) < blinnPhong(N, L, V, 20));
check('roughness 1 is matte (n = 0)', near(shininess(1), 0));
check('roughness 0.1 is glossy (n = 198)', near(shininess(0.1), 198, 1e-9));

// Beer–Lambert
check('no path, no absorption', near(transmittance(2, 0), 1));
check('a longer path absorbs more', transmittance(2, 2) < transmittance(2, 1));
