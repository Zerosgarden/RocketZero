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

export function createSea() {
  // Rings that get wider with distance: detail near the ship, reach to the horizon.
  const rings = 150;
  const seg = 128;
  const pos = [];
  const idx = [];
  for (let i = 0; i <= rings; i++) {
    const r = i === 0 ? 0 : 4 * i + 34000 * Math.pow(i / rings, 7);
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
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      ...SKYU, uTime: { value: 0 }, uSea: { value: 0.3 },
      uFire: { value: new THREE.Vector4(0, 100, 0, 0) },
      uShip: { value: new THREE.Vector4(0, 0, 45.5, 26) },
    },
    vertexShader: `uniform float uTime; uniform float uSea; varying vec3 vW; varying float vH;
      void main(){
        vec4 w = modelMatrix * vec4(position, 1.0);
        float d = length(w.xz - cameraPosition.xz);
        float f = exp(-d / 700.0);
        float h = sin(dot(w.xz, vec2(0.061, 0.031)) + uTime * 0.72) * 0.55 + sin(dot(w.xz, vec2(-0.043, 0.079)) + uTime * 0.86) * 0.35
                + sin(dot(w.xz, vec2(0.150, 0.110)) + uTime * 1.30) * 0.16;
        w.y += h * (0.25 + 1.5 * uSea) * f;
        vW = w.xyz; vH = h * f;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: `${NOISE}${SKY} uniform float uTime; uniform float uSea; uniform vec4 uFire; uniform vec4 uShip; varying vec3 vW; varying float vH;
      vec2 slope(vec2 p, float fine){
        vec2 g = vec2(0.0);
        float far = fine;
        p += 46.0 * vec2(vnoise(p * 0.011), vnoise(p * 0.011 + 9.0)) + 9.0 * vec2(vnoise(p * 0.05 + 3.0), vnoise(p * 0.05 + 17.0));
        g += vec2(0.061, 0.031) * cos(dot(p, vec2(0.061, 0.031)) + uTime * 0.72) * 0.55;
        g += vec2(-0.043, 0.079) * cos(dot(p, vec2(-0.043, 0.079)) + uTime * 0.86) * 0.35;
        g *= (0.8 + 1.6 * uSea) * far * far * (0.35 + 1.3 * vnoise(p * 0.018 + 31.0));
        float e = 0.35;
        vec2 q = p * 0.16 + vec2(uTime * 0.16, uTime * 0.10);
        vec2 r = p * 0.55 - vec2(uTime * 0.30, -uTime * 0.22);
        if (fine < 0.12) return g; // small ripples are invisible from up here
        float a = fbm3(q), b = vnoise(r);
        g += fine * 0.34 * vec2(fbm3(q + vec2(e, 0.0)) - a, fbm3(q + vec2(0.0, e)) - a) / e;
        g += fine * fine * 0.16 * vec2(vnoise(r + vec2(e, 0.0)) - b, vnoise(r + vec2(0.0, e)) - b) / e;
        return g;
      }
      void main(){
        vec3 toCam = cameraPosition - vW;
        float dist = length(toCam);
        vec3 v = toCam / dist;
        float fine = 1.0 / (1.0 + dist / 420.0);
        vec2 g = slope(vW.xz, fine);
        vec3 n = normalize(vec3(-g.x, 1.0, -g.y));
        float rough = 0.10 + 0.22 * smoothstep(200.0, 5000.0, dist);
        float f0 = 0.02 + 0.98 * pow(clamp(1.0 - dot(n, v), 0.0, 1.0), 5.0);
        float fres = mix(f0, min(f0, 0.62), smoothstep(200.0, 6000.0, dist));
        vec3 r = reflect(-v, n); r.y = abs(r.y) + rough * 0.35;
        vec3 deep = vec3(0.003, 0.010, 0.019) + vec3(0.005, 0.016, 0.021) * (0.5 + vH);
        deep *= 0.75 + 0.6 * fbm3(vW.xz * 0.0016);
        vec3 c = mix(deep, skyColor(normalize(r)), fres);
        // Sun glitter
        vec3 h = normalize(v + uSun);
        float sp = pow(max(dot(n, h), 0.0), mix(420.0, 60.0, smoothstep(0.0, 4000.0, dist)));
        c += uGlow * 2.6 * sp * mix(1.6, 0.35, smoothstep(0.0, 5000.0, dist));
        // Firelight: a long broken reflection plus a warm glow underneath
        if (uFire.w > 0.0) {
          vec3 lf = uFire.xyz - vW; float ld = length(lf); lf /= ld;
          vec3 hf = normalize(v + lf);
          float glint = pow(max(dot(n, hf), 0.0), 110.0);
          c += vec3(1.0, 0.52, 0.20) * uFire.w * (glint * 2600.0 / (ld + 60.0) * 0.045 + max(dot(n, lf), 0.0) * 260.0 / (ld * ld + 500.0));
        }
        // Foam along the hull
        vec2 q = abs(vW.xz - uShip.xy) - uShip.zw;
        float edge = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0);
        float foam = edge < 5.0 ? smoothstep(5.0, 0.0, edge) * smoothstep(0.42, 0.75, fbm3(vW.xz * 0.45 + uTime * 0.12)) : 0.0;
        float caps = fine * uSea > 0.03 ? smoothstep(0.62, 0.95, fbm3(vW.xz * 0.045 + uTime * 0.02) + 0.22 * vH + 0.25 * uSea - 0.05) * smoothstep(0.55, 0.8, vnoise(vW.xz * 0.8)) * fine * uSea : 0.0;
        c = mix(c, vec3(0.20, 0.21, 0.26), clamp(foam * 0.55 + caps * 0.7, 0.0, 1.0));
        // Haze to the horizon
        vec3 hz = skyColor(normalize(vec3(-v.x, 0.012, -v.z)));
        c = mix(c, hz, 1.0 - exp(-pow(dist / 15000.0, 1.35)));
        gl_FragColor = vec4(c, 1.0);
      }`,
  });
  const mesh = new THREE.Mesh(geo, mat);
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
    vertexShader: `attribute vec4 aAt; varying vec2 vUv; varying vec3 vW; varying float vNear; varying vec2 vSeed;
      void main(){ vUv = uv; vSeed = aAt.xz * 0.013; vec3 right = normalize(vec3(viewMatrix[0][0], 0.0, viewMatrix[2][0]));
        vec3 w = aAt.xyz + right * position.x * aAt.w * 1.5 + vec3(0.0, 1.0, 0.0) * position.y * aAt.w * 0.34; vW = w;
        vNear = smoothstep(60.0, 520.0, distance(w, cameraPosition));
        gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0); }`,
    fragmentShader: `${NOISE}${SKY} varying vec2 vUv; varying vec3 vW; varying float vNear; varying vec2 vSeed;
      float density(vec2 u){
        vec2 q = (u - 0.5) * 2.0;
        float body = 1.0 - dot(q * vec2(0.95, 1.05), q * vec2(0.95, 1.05));
        vec2 p = u * vec2(6.4, 2.1) + vSeed;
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
        float haze = 1.0 - exp(-distance(vW, cameraPosition) / 7000.0);
        c = mix(c, skyColor(vec3(d.x, max(d.y, 0.01), d.z)), haze);
        gl_FragColor = vec4(c, smoothstep(0.0, 0.55, a) * 0.72 * vNear * (1.0 - haze * 0.7)); }`,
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
    vertexShader: `${NOISE} varying vec3 vW; varying float vCoast;
      void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vCoast = 0.0;
        #if KIND == 0
          vCoast = w.x - 380.0 - 70.0 * (fbm(vec2(w.z * 0.0021, 3.0)) - 0.5) * 2.0;
          w.y -= 3.6 * smoothstep(-25.0, 45.0, vCoast);
        #endif
        vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: `${NOISE}${SKY} varying vec3 vW; varying float vCoast; uniform vec4 uFire;
      vec2 cell(vec2 p){ vec2 n = floor(p), f = fract(p); float a = 9.0, b = 9.0;
        for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++){ vec2 g = vec2(float(i), float(j)); vec2 o = vec2(hash(n + g), hash(n + g + 31.7)) * 0.86 + 0.07; float d = length(g + o - f); if (d < a){ b = a; a = d; } else if (d < b) b = d; }
        return vec2(b - a, a); }
      void main(){
        vec3 toCam = cameraPosition - vW; float dist = length(toCam); vec3 v = toCam / dist;
        vec3 sunlight = uGlow * 1.9 * max(uSun.y * 1.6 + 0.10, 0.0);
        vec3 ambient = uMidA * 1.6 + uZenith * 1.2 + uLowA * 0.35;
        vec3 c; float haze = 1.0;
        #if KIND == 2
          float h = clamp(vW.y / 1200.0, 0.0, 1.0);
          float ridge = fbm(vec2(atan(vW.z, vW.x) * 46.0, vW.y * 0.0042)) ;
          vec3 rock = mix(vec3(0.24, 0.16, 0.12), vec3(0.42, 0.31, 0.24), ridge);
          float face = clamp(0.55 + 0.9 * (ridge - 0.5) + 0.35 * dot(normalize(vec3(-vW.x, 0.0, -vW.z)), uSun), 0.0, 1.0);
          c = rock * (ambient * 0.9 + sunlight * face * 0.8);
          haze = mix(0.50 + 0.22 * h, 0.97, smoothstep(250.0, 1800.0, cameraPosition.y));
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
              soil *= 0.93 + 0.14 * hash(floor(vW.xz * 0.20)) * fadeC;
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
          haze = 1.0 - exp(-pow(dist / 9000.0, 1.3));
        #endif
        vec3 hz = skyColor(normalize(vec3(-v.x, 0.018, -v.z)));
        gl_FragColor = vec4(mix(c, hz, haze), 1.0);
      }`,
  });
}
