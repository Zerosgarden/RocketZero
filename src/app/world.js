// Sky, sea and clouds. Everything is procedural; there are no image files.
import * as THREE from 'three';

export const SUN = new THREE.Vector3(-0.78, 0.105, -0.62).normalize();

// One sky per place. All shaders share these uniforms, so changing them changes everything at once.
const rgb = (r, g, b) => new THREE.Vector3(r, g, b);
const LOOKS = {
  ship: {
    sun: [-0.78, 0.105, -0.62], light: 0xffa565, power: 4.6, fill: [0x5b6f9e, 0x1a2230, 1.5],
    uZenith: rgb(0.008, 0.019, 0.055), uMidA: rgb(0.026, 0.052, 0.118), uMidB: rgb(0.085, 0.092, 0.160),
    uLowA: rgb(0.092, 0.092, 0.150), uLowB: rgb(0.820, 0.300, 0.100), uBand: rgb(0.115, 0.040, 0.058), uGlow: rgb(1.0, 0.42, 0.14),
  },
  coast: {
    sun: [-0.70, 0.045, -0.71], light: 0xff8a58, power: 1.5, fill: [0x46649c, 0x10161f, 1.35],
    uZenith: rgb(0.003, 0.010, 0.034), uMidA: rgb(0.008, 0.032, 0.080), uMidB: rgb(0.026, 0.060, 0.120),
    uLowA: rgb(0.030, 0.062, 0.110), uLowB: rgb(0.520, 0.190, 0.085), uBand: rgb(0.012, 0.022, 0.034), uGlow: rgb(0.62, 0.24, 0.09),
  },
  desert: {
    sun: [-0.76, 0.20, -0.62], light: 0xffbd80, power: 4.4, fill: [0x6c88b8, 0x5a4028, 1.15],
    uZenith: rgb(0.012, 0.045, 0.135), uMidA: rgb(0.040, 0.105, 0.225), uMidB: rgb(0.115, 0.160, 0.240),
    uLowA: rgb(0.205, 0.165, 0.165), uLowB: rgb(0.780, 0.400, 0.170), uBand: rgb(0.070, 0.026, 0.014), uGlow: rgb(0.95, 0.60, 0.30),
  },
};
const SKYU = { uSun: { value: SUN } };
for (const k of ['uZenith', 'uMidA', 'uMidB', 'uLowA', 'uLowB', 'uBand', 'uGlow']) SKYU[k] = { value: new THREE.Vector3() };
export function setLook(name) {
  const l = LOOKS[name];
  SUN.set(...l.sun).normalize();
  for (const k of Object.keys(SKYU)) if (k !== 'uSun') SKYU[k].value.copy(l[k]);
  return l;
}
setLook('ship');

const NOISE = /* glsl */ `
float hash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float vnoise(vec2 p){ vec2 i = floor(p), f = fract(p); vec2 u = f*f*(3.0-2.0*f);
  return mix(mix(hash(i), hash(i+vec2(1,0)), u.x), mix(hash(i+vec2(0,1)), hash(i+vec2(1,1)), u.x), u.y); }
float fbm3(vec2 p){ float a = 0.5, s = 0.0; for (int i = 0; i < 3; i++){ s += a * vnoise(p); p = mat2(1.6,1.2,-1.2,1.6) * p; a *= 0.5; } return s; }
float fbm(vec2 p){ float a = 0.5, s = 0.0; for (int i = 0; i < 5; i++){ s += a * vnoise(p); p = mat2(1.6,1.2,-1.2,1.6) * p; a *= 0.5; } return s; }
`;

const SKY = /* glsl */ `
uniform vec3 uSun, uZenith, uMidA, uMidB, uLowA, uLowB, uBand, uGlow;
vec3 skyColor(vec3 d){
  float h = max(d.y, 0.0);
  float side = dot(normalize(vec3(d.x, 0.0, d.z) + 1e-5), normalize(vec3(uSun.x, 0.0, uSun.z)));
  float toSun = clamp(0.5 + 0.5 * side, 0.0, 1.0);
  vec3 zenith = uZenith;
  vec3 middle = mix(uMidA, uMidB, toSun);
  vec3 low = mix(uLowA, uLowB, pow(toSun, 3.2));
  vec3 c = mix(low, middle, smoothstep(0.0, 0.20, h));
  c = mix(c, zenith, smoothstep(0.10, 0.65, h));
  // The earth's own shadow and the pink band above it, opposite the sun
  c += uBand * exp(-pow((h - 0.13) / 0.075, 2.0)) * (1.0 - toSun) * 0.9;
  float s = max(dot(d, uSun), 0.0);
  c += uGlow * (0.34 * pow(s, 22.0) + 0.7 * pow(s, 260.0));
  return c;
}
`;

export function createSky() {
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: { ...SKYU, uTime: { value: 0 } },
    vertexShader: 'varying vec3 vD; void main(){ vD = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `${NOISE}${SKY} varying vec3 vD; uniform float uTime;
      void main(){
        vec3 d = normalize(vD);
        vec3 c = skyColor(d);
        float s = dot(d, uSun);
        c += uGlow * 8.0 * smoothstep(0.99985, 0.99994, s);
        if (d.y > 0.015) {
          // High, thin cloud streaks catching the last light
          vec2 p = d.xz / (d.y + 0.09);
          float n = fbm3(p * vec2(0.55, 1.5) + vec2(uTime * 0.002, 0.0)) * 1.07;
          float streak = smoothstep(0.50, 0.86, n) * smoothstep(0.015, 0.14, d.y) * (1.0 - smoothstep(0.35, 0.95, d.y));
          float lit = pow(clamp(0.5 + 0.5 * s, 0.0, 1.0), 3.0);
          c = mix(c, mix(uLowA * 0.95, uGlow * 0.92 + vec3(0.03), lit), streak * 0.55);
          // First stars overhead
          vec2 g = floor(d.xz / (1.0 + d.y) * 420.0);
          float star = step(0.9972, hash(g)) * smoothstep(0.35, 0.8, d.y);
          c += vec3(0.55, 0.62, 0.8) * star * hash(g + 7.0) * 0.7 * smoothstep(0.045, 0.012, uZenith.b * 0.5);
        }
        gl_FragColor = vec4(c, 1.0);
      }`,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(30000, 48, 32), mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = -10;
  return mesh;
}

// Air: haze thins out with height, so looking down from high up stays clear while the horizon fades.
// GROUND: the round earth, starting far enough out that nothing near the landing site is moved by it.
const AIR = /* glsl */ `
float airPath(float dist, float y0, float y1){
  float a = max(y0, 0.0) / 1500.0, b = max(y1, 0.0) / 1500.0, d = a - b;
  return dist * (abs(d) < 0.002 ? exp(-a) : (exp(-b) - exp(-a)) / d);
}
// v points from the surface to the camera
vec3 hazeColor(vec3 v){
  vec3 low = skyColor(-v);
  vec3 down = uMidA * 0.9 + uMidB * 0.6 + uLowB * 0.05;
  return mix(low, down, smoothstep(0.02, 0.42, v.y));
}
`;
const GROUND = /* glsl */ `
float bend(vec2 p){ float d = max(0.0, distance(p, cameraPosition.xz) - 12000.0); return d * d / 1.274e7; }
// Distance to the coastline: negative on land, the water starts at 18
float coast(vec2 p){ if (abs(p.x - 390.0) > 130.0) return p.x - 380.0; return p.x - 380.0 - 140.0 * (fbm(vec2(p.y * 0.0021, 3.0)) - 0.5); }
`;

// A disc of rings that get wider with distance: detail in the middle, reach beyond the horizon.
export function discGeometry(step) {
  const rings = 160;
  const seg = 144;
  const pos = [];
  const idx = [];
  for (let i = 0; i <= rings; i++) {
    const r = i === 0 ? 0 : step * i + 300000 * (i / rings) ** 10;
    for (let j = 0; j < seg; j++) {
      const a = (j / seg) * Math.PI * 2;
      pos.push(Math.cos(a) * r, 0, Math.sin(a) * r);
    }
  }
  for (let i = 0; i < rings; i++) {
    for (let j = 0; j < seg; j++) {
      const a = i * seg + j;
      const b = i * seg + ((j + 1) % seg);
      idx.push(a, b, a + seg, b, b + seg, a + seg);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  return geo;
}

// Many waves of different length and direction. Two or three would add up to a chessboard from above.
const WAVES = (() => {
  const list = [];
  let s = 41;
  const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
  const n = 16;
  for (let i = 0; i < n; i++) {
    const length = 175 * (6.5 / 175) ** (i / (n - 1)) * (0.92 + 0.16 * rnd());
    const spread = 0.35 + 0.75 * (i / (n - 1)); // long swell runs together, short waves go everywhere
    const a = 0.62 + spread * (((i * 0.618) % 1) * 2 - 1) + 0.12 * (rnd() - 0.5);
    const k = (2 * Math.PI) / length;
    list.push({ x: k * Math.cos(a), z: k * Math.sin(a), k, w: Math.sqrt(9.81 * k), phase: rnd() * 6.283, high: (length / 175) ** 0.75 });
  }
  // Heights in units of their usual size, so that 1 is a normal crest
  const usual = Math.sqrt(list.reduce((t, o) => t + (o.high * o.high) / 2, 0));
  for (const o of list) o.high /= usual;
  return list;
})();
const num = (x) => x.toFixed(6);

// Random values worked out once and looked up afterwards, which is much cheaper than hashing per pixel
function noiseTexture(size = 256, seed = 5) {
  let v = seed;
  const data = new Uint8Array(size * size * 4);
  for (let i = 0; i < data.length; i++) { v = (v * 16807) % 2147483647; data[i] = (v / 2147483647) * 256; }
  const t = new THREE.DataTexture(data, size, size);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = t.minFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}

export function createSea() {
  const steep = 0.032; // slope of each wave in light wind
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      ...SKYU, uTime: { value: 0 }, uSea: { value: 0.3 },
      uFire: { value: new THREE.Vector4(0, 100, 0, 0) },
      uShip: { value: new THREE.Vector4(0, 0, 45.5, 26) },
      uShore: { value: 0 }, uNoise: { value: noiseTexture() },
    },
    vertexShader: `${NOISE}${GROUND} uniform float uTime; uniform float uSea; varying vec3 vW;
      void main(){
        vec4 w = modelMatrix * vec4(position, 1.0);
        float h = 0.0;
        ${WAVES.slice(0, 6).map((o) => `h += ${num((steep * 0.8) / o.k)} * sin(dot(w.xz, vec2(${num(o.x)}, ${num(o.z)})) - ${num(o.w)} * uTime + ${num(o.phase)});`).join('\n        ')}
        w.y += h * (0.35 + 1.5 * uSea) * exp(-distance(w.xyz, cameraPosition) / 700.0);
        w.y -= bend(w.xz);
        vW = w.xyz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: `${NOISE}${SKY}${AIR}${GROUND} uniform float uTime; uniform float uSea; uniform vec4 uFire; uniform vec4 uShip; uniform float uShore; uniform sampler2D uNoise; varying vec3 vW;
      vec2 soft(vec2 p){ vec2 i = floor(p), f = fract(p); return textureLod(uNoise, (i + f*f*(3.0-2.0*f) + 0.5) / 256.0, 0.0).rg; }
      // Noise with its slope, on a hash that keeps its precision far away from the origin
      float hash2(vec2 p){ vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
      vec3 noised(vec2 p){
        vec2 i = floor(p), f = fract(p), u = f*f*f*(f*(f*6.0-15.0)+10.0), du = 30.0*f*f*(f*(f-2.0)+1.0);
        float a = hash2(i), b = hash2(i + vec2(1,0)), c = hash2(i + vec2(0,1)), d = hash2(i + vec2(1,1));
        return vec3(a + (b-a)*u.x + (c-a)*u.y + (a-b-c+d)*u.x*u.y, du * (vec2(b-a, c-a) + (a-b-c+d)*u.yx));
      }
      float cloudy(vec2 p){ float a = 0.5, s = 0.0; for (int i = 0; i < 3; i++){ s += a * soft(p).x; p = mat2(1.6,1.2,-1.2,1.6) * p; a *= 0.5; } return s * 1.07; }

      // Slope and height of the waves. A wave too fine for the pixel fades out, and what it did to
      // the light is kept as roughness (lost). That is what stops patterns and shimmer from high up.
      vec2 slope; float height; float lost;
      void wave(vec2 p, vec2 k, vec2 dir, float w, float phase, float high, float s, vec2 fx, vec2 fy){
        float px = abs(dot(k, fx)) + abs(dot(k, fy));
        if (px > 4.7) { lost += 0.5 * s * s; return; }
        float keep = 1.0 - 0.0452 * px * px; keep *= keep;
        float t = dot(p, k) - w * uTime + phase;
        slope += dir * (cos(t) * s * keep);
        height += high * sin(t) * keep;
        lost += 0.5 * s * s * (1.0 - keep * keep);
      }
      void main(){
        float shore = 1e5;
        vec3 toCam = cameraPosition - vW;
        float dist = length(toCam);
        if (uShore > 0.5) {
          shore = coast(vW.xz) - 18.0;
          // Land and sea never lie on top of each other from far away, where depth is too coarse to sort them
          if (shore < -mix(30.0, 1.5, smoothstep(500.0, 2200.0, dist))) discard;
        }
        vec3 v = toCam / dist;
        float fine = 1.0 / (1.0 + dist / 420.0);
        vec2 fx = dFdx(vW.xz), fy = dFdy(vW.xz);

        slope = vec2(0.0); height = 0.0; lost = 0.0;
        // Waves come in groups, and gusts leave rougher and calmer patches
        float group = 0.45 + 1.1 * soft(vW.xz * 0.0042 + 31.0).x;
        float patchy = cloudy(vW.xz * 0.00055 + 5.0 * soft(vW.xz * 0.00021).x);
        // Along the surface only the near waves show, further out they hide behind each other
        float above = smoothstep(0.08, 0.32, v.y);
        float s = ${num(steep)} * (0.8 + 1.6 * uSea) * group * mix(0.62 * fine * fine, 1.0, above);
        // Crests are never perfectly straight
        vec2 p = vW.xz + 30.0 * (soft(vW.xz * 0.008) - 0.5) + 7.0 * (soft(vW.xz * 0.045 + 3.0) - 0.5);
        ${WAVES.map((o) => `wave(p, vec2(${num(o.x)}, ${num(o.z)}), vec2(${num(o.x / o.k)}, ${num(o.z / o.k)}), ${num(o.w)}, ${num(o.phase)}, ${num(o.high)}, s, fx, fy);`).join('\n        ')}
        height *= mix(exp(-dist / 700.0), 1.0, above);
        // Ripples
        float rip = smoothstep(0.06, 0.20, fine);
        if (rip > 0.0) {
          vec2 q = vW.xz * 0.16 + vec2(uTime * 0.16, uTime * 0.10);
          vec2 r = vW.xz * 0.55 - vec2(uTime * 0.30, -uTime * 0.22);
          mat2 m = mat2(1.6, 1.2, -1.2, 1.6);
          vec2 g = 0.5 * noised(q).yz + 0.25 * (noised(m * q).yz * m) + 0.125 * (noised(m * (m * q)).yz * m) * m;
          slope -= rip * (fine * 0.30 * g + fine * fine * 0.14 * noised(r).yz);
        }

        // How rough the sea is below what a pixel can show (Cox and Munk, slopes against wind speed)
        float wind = min(uSea * 45.0, 32.0);
        float rough = mix(0.0048, (0.003 + 0.0051 * wind) * (0.45 + 1.0 * patchy), smoothstep(0.0, 4000.0, dist)) + lost;
        float sigma = sqrt(rough * 0.5);

        vec3 n = normalize(vec3(-slope.x, 1.0, -slope.y));
        float up = clamp(1.0 - dot(n, v), 0.0, 1.0);
        float flat0 = 0.02 + 0.98 * pow(up, 5.0);
        float fres = mix(mix(flat0, min(flat0, 0.62), smoothstep(200.0, 6000.0, dist)), 0.02 + 0.98 * pow(up, 5.0 * exp(-2.69 * sigma)) / (1.0 + 22.7 * pow(sigma, 1.5)), above);
        vec3 r = reflect(-v, n); r.y = abs(r.y) + mix(0.035 + 0.077 * smoothstep(200.0, 5000.0, dist), 0.02 + 0.65 * sigma, above);
        vec3 deep = vec3(0.003, 0.010, 0.019) + vec3(0.005, 0.016, 0.021) * clamp(0.5 + 0.34 * height * group, 0.0, 1.8);
        deep *= 0.62 + 0.9 * patchy;
        vec3 c = mix(deep, skyColor(normalize(r)), fres);
        // Sun glitter: the share of the surface that happens to face the right way
        vec3 h = normalize(v + uSun);
        float nh = max(dot(n, h), 0.02);
        float facing = 0.02 + 0.98 * pow(1.0 - max(dot(v, h), 0.0), 5.0);
        c += uGlow * 0.052 * min(1.0, 1.5 * facing) / rough * 0.4 * exp(-(1.0 / (nh * nh) - 1.0) / rough);
        // Firelight: a long broken reflection plus a warm glow underneath
        if (uFire.w > 0.0) {
          vec3 lf = uFire.xyz - vW; float ld = length(lf); lf /= ld;
          vec3 hf = normalize(v + lf);
          float glint = pow(max(dot(n, hf), 0.0), 110.0);
          c += vec3(1.0, 0.52, 0.20) * uFire.w * (glint * 2600.0 / (ld + 60.0) * 0.045 + max(dot(n, lf), 0.0) * 260.0 / (ld * ld + 500.0));
        }
        // Foam: along the hull, on the beach, and white caps torn into streaks by the wind
        vec2 q = abs(vW.xz - uShip.xy) - uShip.zw;
        float edge = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0);
        float foam = edge < 5.0 ? smoothstep(5.0, 0.0, edge) * smoothstep(0.42, 0.75, fbm3(vW.xz * 0.45 + uTime * 0.12)) : 0.0;
        if (shore < 60.0) foam = max(foam, smoothstep(26.0, 2.0, shore + 9.0 * sin(uTime * 0.35 + vW.z * 0.013) + 22.0 * (cloudy(vW.xz * 0.05) - 0.5)) * mix(0.5, 0.25 + 0.75 * cloudy(vW.xz * 0.35 + uTime * 0.05), fine));
        // White caps sit on the crests; around them the foam is a fine net
        float caps = 0.0;
        float where = 0.17 * height * group + 0.9 * (cloudy(vW.xz * 0.021 + uTime * vec2(0.020, 0.012)) - 0.47) + 0.62 * uSea + 0.25 * (patchy - 0.45);
        if (where > 0.42) {
          vec2 wob = 1.7 * soft(vW.xz * 0.33);
          float detail = smoothstep(0.20, 0.42, fine);
          float crest = smoothstep(0.58, 0.98, where);
          float close = 0.0;
          float wide = 0.0;
          if (detail > 0.0) {
            float lumps = cloudy(vW.xz * 0.24 + wob) + 0.06 * (soft(vW.xz * 1.9).x - 0.5);
            float net = 1.0 - smoothstep(0.0, 0.085, abs(cloudy(vW.xz * 0.40 + wob * 1.4 + 11.0) - 0.50));
            close = crest * smoothstep(0.60 - 0.22 * crest, 0.74 - 0.10 * crest, lumps) + 0.42 * smoothstep(0.42, 0.75, where) * net;
          }
          // Too far away for single flecks: what is left is a broken grey sheen
          if (detail < 1.0) wide = (0.50 * crest + 0.07 * smoothstep(0.42, 0.75, where)) * smoothstep(0.28, 0.66, cloudy(vW.xz * 0.085 + wob * 0.6 + 5.0));
          caps = mix(wide, close, detail) * min(1.0, 1.3 * uSea) * exp(-dist / 12000.0);
        }
        c = mix(c, vec3(0.20, 0.21, 0.26), clamp(foam * 0.55 + caps * 0.7, 0.0, 1.0));
        // Haze to the horizon
        float haze = 1.0 - exp(-pow(airPath(dist, cameraPosition.y, 0.0) / 15000.0, 1.35));
        c = mix(c, hazeColor(v), haze);
        gl_FragColor = vec4(c, 1.0);
      }`,
  });
  const mesh = new THREE.Mesh(discGeometry(4), mat);
  mesh.frustumCulled = false;
  return mesh;
}

// A wisp of smoke: layered noise that fades out towards the edge.
export function smokeTexture(size = 128, seed = 3) {
  let r = seed;
  const rnd = () => { r = (r * 16807) % 2147483647; return r / 2147483647; };
  const G = 32;
  const grid = Array.from({ length: G * G }, rnd);
  const at = (x, y) => grid[(((y % G) + G) % G) * G + (((x % G) + G) % G)];
  const noise = (x, y) => {
    const i = Math.floor(x); const j = Math.floor(y);
    let u = x - i; let v = y - j;
    u = u * u * (3 - 2 * u); v = v * v * (3 - 2 * v);
    return (at(i, j) * (1 - u) + at(i + 1, j) * u) * (1 - v) + (at(i, j + 1) * (1 - u) + at(i + 1, j + 1) * u) * v;
  };
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const px = (x + 0.5) / size - 0.5; const py = (y + 0.5) / size - 0.5;
      const d = Math.sqrt(px * px + py * py) * 2;
      let n = 0; let amp = 0.55; let f = 4.2;
      for (let o = 0; o < 4; o++) { n += amp * noise(px * f + 9 + o * 5.3, py * f + 4 + o * 3.1); amp *= 0.52; f *= 2.05; }
      const edge = Math.max(0, 1 - d * d);
      const a = Math.max(0, edge * edge * (0.25 + 1.25 * n) - 0.12) * 1.25;
      const k = (y * size + x) * 4;
      data[k] = data[k + 1] = data[k + 2] = data[k + 3] = Math.min(255, a * 255);
    }
  }
  const t = new THREE.DataTexture(data, size, size);
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

// Loose cloud banks between 900 and 2100 m, so that falling through the air is visible.
export function createClouds(count = 64) {
  const g = new THREE.PlaneGeometry(1, 1);
  const geo = new THREE.InstancedBufferGeometry();
  geo.index = g.index;
  geo.setAttribute('position', g.attributes.position);
  geo.setAttribute('uv', g.attributes.uv);
  const at = [];
  let s = 77;
  const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
  for (let i = 0; i < count; i++) {
    const a = rnd() * Math.PI * 2;
    const d = 300 + 5200 * Math.sqrt(rnd());
    at.push(Math.cos(a) * d, 950 + 1250 * rnd(), Math.sin(a) * d, 520 + 900 * rnd());
  }
  geo.setAttribute('aAt', new THREE.InstancedBufferAttribute(new Float32Array(at), 4));
  geo.instanceCount = count;
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    uniforms: { ...SKYU, uTime: { value: 0 } },
    vertexShader: `attribute vec4 aAt; varying vec2 vUv; varying vec3 vW; varying float vNear; varying vec2 vSeed; varying float vTall;
      void main(){ vUv = uv; vSeed = aAt.xz * 0.013; vec3 right = normalize(vec3(viewMatrix[0][0], 0.0, viewMatrix[2][0]));
        // Seen from above a cloud turns its broad side to the camera instead of becoming a line
        float over = smoothstep(0.12, 0.75, abs(normalize(cameraPosition - aAt.xyz).y));
        vec3 upward = normalize(mix(vec3(0.0, 1.0, 0.0), vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]), over));
        vec3 w = aAt.xyz + right * position.x * aAt.w * 1.5 + upward * position.y * aAt.w * mix(0.34, 0.80, over); vW = w; vTall = mix(1.0, 2.0, over);
        vNear = smoothstep(60.0, 520.0, distance(w, cameraPosition));
        gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0); }`,
    fragmentShader: `${NOISE}${SKY}${AIR} varying vec2 vUv; varying vec3 vW; varying float vNear; varying vec2 vSeed; varying float vTall;
      float density(vec2 u){
        vec2 q = (u - 0.5) * 2.0;
        float body = 1.0 - dot(q * vec2(0.95, 1.05), q * vec2(0.95, 1.05));
        vec2 p = vec2(u.x * 6.4, (u.y - 0.5) * 2.1 * vTall + 1.05) + vSeed;
        if (body < -0.75) return -1.0; // far outside: nothing to compute
        float n = fbm3(p + 0.8 * vec2(vnoise(p * 1.7), vnoise(p * 1.7 + 4.0))) * 1.08;
        return body * 0.85 + (n - 0.5) * 2.1 - 0.42;
      }
      void main(){
        float a = density(vUv);
        if (a < 0.0) discard;
        // Light comes from the side: compare with the density a little further towards the sun
        float up = density(vUv + vec2(0.0, 0.07));
        float edge = clamp((a - up) * 1.5 + 0.35, 0.0, 1.0);
        vec3 d = normalize(vW - cameraPosition); float s = clamp(0.5 + 0.5 * dot(d, uSun), 0.0, 1.0);
        vec3 shade = uMidA * 0.9 + vec3(0.020, 0.012, 0.0);
        vec3 lit = mix(uLowA * 1.3 + uBand * 1.5, uGlow + vec3(0.02), pow(s, 2.0));
        vec3 c = mix(shade, lit, edge * (0.45 + 0.55 * smoothstep(0.2, 0.8, vUv.y)));
        float haze = 1.0 - exp(-airPath(distance(vW, cameraPosition), cameraPosition.y, vW.y) / 7000.0 * 1.6);
        c = mix(c, skyColor(vec3(d.x, max(d.y, 0.01), d.z)), haze);
        gl_FragColor = vec4(c, smoothstep(0.0, 0.35 + 0.20 * vTall * vTall, a) * 0.72 * vNear * (1.0 - haze * 0.7)); }`,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 5;
  return mesh;
}

// Ground seen from the air and from close up. kind: 0 coast, 1 salt lake, 2 distant mountains
export function groundMaterial(kind) {
  return new THREE.ShaderMaterial({
    side: kind === 2 ? THREE.DoubleSide : THREE.FrontSide,
    defines: { KIND: kind },
    uniforms: { ...SKYU, uFire: { value: new THREE.Vector4(0, 100, 0, 0) } },
    vertexShader: `${NOISE}${GROUND} varying vec3 vW; varying vec3 vN;
      void main(){ vN = normal; vec4 w = modelMatrix * vec4(position, 1.0);
        #if KIND == 0
          w.y -= 3.6 * smoothstep(-25.0, 45.0, coast(w.xz));
        #endif
        #if KIND != 2
          w.y -= bend(w.xz);
        #endif
        vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: `${NOISE}${SKY}${AIR}${GROUND} varying vec3 vW; varying vec3 vN; uniform vec4 uFire;
      vec2 cell(vec2 p){ vec2 n = floor(p), f = fract(p); float a = 9.0, b = 9.0;
        for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++){ vec2 g = vec2(float(i), float(j)); vec2 o = vec2(hash(n + g), hash(n + g + 31.7)) * 0.86 + 0.07; float d = length(g + o - f); if (d < a){ b = a; a = d; } else if (d < b) b = d; }
        return vec2(b - a, a); }
      void main(){
        vec3 toCam = cameraPosition - vW; float dist = length(toCam); vec3 v = toCam / dist;
        #if KIND == 0
          float vCoast = coast(vW.xz);
          if (vCoast - 18.0 > mix(40.0, 1.5, smoothstep(500.0, 2200.0, dist))) discard;
        #endif
        vec3 sunlight = uGlow * 1.9 * max(uSun.y * 1.6 + 0.10, 0.0);
        vec3 ambient = uMidA * 1.6 + uZenith * 1.2 + uLowA * 0.35;
        vec3 c; float haze = 1.0;
        #if KIND == 2
          vec3 n = normalize(vN);
          float grain = fbm(vW.xz * 0.0052 + vW.y * 0.004);
          vec3 plain = mix(vec3(0.245, 0.165, 0.105), vec3(0.50, 0.395, 0.295), smoothstep(0.30, 0.72, fbm3(vW.xz * 0.0031 + 2.0) * 1.07));
          vec3 rock = mix(vec3(0.24, 0.16, 0.12), vec3(0.42, 0.31, 0.24), grain);
          rock = mix(plain, rock, smoothstep(10.0, 190.0, vW.y + 260.0 * (0.97 - n.y) + 90.0 * (grain - 0.5)));
          float lam = max(dot(n, normalize(vec3(uSun.x, uSun.y + 0.08, uSun.z))) + 0.10 * (grain - 0.5), 0.0) / max(uSun.y + 0.08, 0.05);
          c = rock * (ambient * (0.6 + 0.4 * n.y) + sunlight * (0.35 + 0.65 * min(lam, 2.0)));
          haze = 1.0 - exp(-pow(airPath(dist, cameraPosition.y, vW.y) / 9000.0, 1.3));
        #else
          float fine = 1.0 / (1.0 + dist / 90.0);
          float big = fbm3(vW.xz * 0.0031 + 2.0) * 1.07;
          float mid = fbm3(vW.xz * 0.045) * 1.07;
          vec2 g = vec2(0.0);
          #if KIND == 1
            vec3 soil = mix(vec3(0.245, 0.165, 0.105), vec3(0.50, 0.395, 0.295), smoothstep(0.30, 0.72, big + 0.25 * (mid - 0.5)));
            if (dist < 1100.0) {
              vec2 k = cell(vW.xz * 0.20 + 0.9 * vec2(vnoise(vW.xz * 0.35), vnoise(vW.xz * 0.35 + 7.0)));
              float w = 0.05 + dist * 0.00035;
              float crack = 1.0 - smoothstep(0.0, w, k.x);
              float fadeC = smoothstep(1100.0, 80.0, dist);
              soil *= 1.0 - 0.42 * crack * fadeC;
              soil += 0.10 * smoothstep(w, w * 2.2, k.x) * (1.0 - smoothstep(w * 2.2, w * 4.5, k.x)) * fadeC;
              soil *= 1.0 + (0.14 * hash(floor(vW.xz * 0.20)) - 0.07) * fadeC;
            }
          #else
            vec3 grass = mix(vec3(0.050, 0.066, 0.040), vec3(0.120, 0.115, 0.070), smoothstep(0.35, 0.7, mid * 0.6 + big * 0.4));
            vec3 sand = vec3(0.40, 0.34, 0.26);
            vec3 soil = mix(grass, sand, smoothstep(-70.0, -18.0, vCoast));
            soil = mix(soil, vec3(0.20, 0.17, 0.13), smoothstep(8.0, 22.0, vCoast) * 0.7);
            float lane = min(abs(vW.z - 60.0 - vW.x * -0.35 + 30.0 * sin(vW.x * 0.004)), 900.0);
            soil = mix(soil, vec3(0.13, 0.13, 0.135), (1.0 - smoothstep(5.0, 6.5, lane)) * step(vW.x, -58.0));
            float r = length(vW.xz);
            soil = mix(soil, vec3(0.17, 0.165, 0.155), 1.0 - smoothstep(84.0, 88.0, r + 3.0 * (mid - 0.5)));
          #endif
          float e = 0.6;
          float n0 = vnoise(vW.xz * 0.9);
          g = vec2(vnoise(vW.xz * 0.9 + vec2(e, 0.0)) - n0, vnoise(vW.xz * 0.9 + vec2(0.0, e)) - n0) * 0.5 * fine;
          vec3 n = normalize(vec3(-g.x, 1.0, -g.y));
          float lam = max(dot(n, normalize(vec3(uSun.x, uSun.y + 0.08, uSun.z))), 0.0) / max(uSun.y + 0.08, 0.05);
          c = soil * (ambient + sunlight * (0.35 + 0.65 * lam));
          if (uFire.w > 0.0) {
            vec3 lf = uFire.xyz - vW; float ld = length(lf);
            c += soil * vec3(1.0, 0.50, 0.19) * uFire.w * max(dot(n, lf / ld), 0.0) * 5200.0 / (ld * ld + 260.0);
          }
          #if KIND == 0
            float rr = length(vW.xz); c += soil * vec3(1.0, 0.86, 0.66) * 0.75 * exp(-rr * rr / 16000.0);
          #endif
          haze = 1.0 - exp(-pow(airPath(dist, cameraPosition.y, 0.0) / 9000.0, 1.3));
        #endif
        gl_FragColor = vec4(mix(c, hazeColor(v), haze), 1.0);
      }`,
  });
}
