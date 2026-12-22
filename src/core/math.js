// Small vector / quaternion helpers. Plain arrays, no dependencies.
// World frame: x east, y up, z south. Body frame: +y along the rocket, towards the nose.
// Quaternions are [x, y, z, w] and rotate body -> world.

export const DEG = Math.PI / 180;

export const clamp = (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x);
export const lerp = (a, b, t) => a + (b - a) * t;

export const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const scale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
export const addScaled = (a, b, s) => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
export const norm = (a) => Math.sqrt(a[0] * a[0] + a[1] * a[1] + a[2] * a[2]);
export const unit = (a) => {
  const n = norm(a);
  return n > 1e-12 ? scale(a, 1 / n) : [0, 1, 0];
};

export function qMul(a, b) {
  const [ax, ay, az, aw] = a;
  const [bx, by, bz, bw] = b;
  return [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ];
}

export function qNormalize(q) {
  const n = Math.sqrt(q[0] * q[0] + q[1] * q[1] + q[2] * q[2] + q[3] * q[3]);
  return [q[0] / n, q[1] / n, q[2] / n, q[3] / n];
}

export const qConj = (q) => [-q[0], -q[1], -q[2], q[3]];

// Quaternion for a rotation vector (axis * angle).
export function qFromRotVec(r) {
  const a = norm(r);
  if (a < 1e-9) return qNormalize([r[0] / 2, r[1] / 2, r[2] / 2, 1]);
  const s = Math.sin(a / 2) / a;
  return [r[0] * s, r[1] * s, r[2] * s, Math.cos(a / 2)];
}

// Rotate v from body to world.
export function qRotate(q, v) {
  const [x, y, z, w] = q;
  const tx = 2 * (y * v[2] - z * v[1]);
  const ty = 2 * (z * v[0] - x * v[2]);
  const tz = 2 * (x * v[1] - y * v[0]);
  return [
    v[0] + w * tx + y * tz - z * ty,
    v[1] + w * ty + z * tx - x * tz,
    v[2] + w * tz + x * ty - y * tx,
  ];
}

// Rotate v from world to body.
export const qRotateInv = (q, v) => qRotate(qConj(q), v);

// Solve a 3x3 linear system given as rows. Returns null if it is close to singular.
export function solve3(m, b) {
  const [a1, a2, a3] = m;
  const c0 = a2[1] * a3[2] - a2[2] * a3[1];
  const c1 = a2[2] * a3[0] - a2[0] * a3[2];
  const c2 = a2[0] * a3[1] - a2[1] * a3[0];
  const det = a1[0] * c0 + a1[1] * c1 + a1[2] * c2;
  if (Math.abs(det) < 1e-12) return null;
  const d = 1 / det;
  return [
    d * (c0 * b[0] + (a1[2] * a3[1] - a1[1] * a3[2]) * b[1] + (a1[1] * a2[2] - a1[2] * a2[1]) * b[2]),
    d * (c1 * b[0] + (a1[0] * a3[2] - a1[2] * a3[0]) * b[1] + (a1[2] * a2[0] - a1[0] * a2[2]) * b[2]),
    d * (c2 * b[0] + (a1[1] * a3[0] - a1[0] * a3[1]) * b[1] + (a1[0] * a2[1] - a1[1] * a2[0]) * b[2]),
  ];
}

// Seeded random numbers, so every flight can be repeated exactly.
export function makeRng(seed) {
  let s = seed >>> 0;
  const uniform = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  let spare = null;
  const gauss = () => {
    if (spare !== null) {
      const g = spare;
      spare = null;
      return g;
    }
    let u;
    let v;
    let r;
    do {
      u = 2 * uniform() - 1;
      v = 2 * uniform() - 1;
      r = u * u + v * v;
    } while (r >= 1 || r === 0);
    const f = Math.sqrt((-2 * Math.log(r)) / r);
    spare = v * f;
    return u * f;
  };
  return { uniform, gauss, range: (a, b) => a + (b - a) * uniform() };
}
