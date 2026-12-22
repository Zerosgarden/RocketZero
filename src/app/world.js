// Sky, sea and clouds. Everything is procedural; there are no image files.
import * as THREE from 'three';

export const SUN = new THREE.Vector3(-0.78, 0.105, -0.62).normalize();

const NOISE = /* glsl */ `
float hash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float vnoise(vec2 p){ vec2 i = floor(p), f = fract(p); vec2 u = f*f*(3.0-2.0*f);
  return mix(mix(hash(i), hash(i+vec2(1,0)), u.x), mix(hash(i+vec2(0,1)), hash(i+vec2(1,1)), u.x), u.y); }
float fbm(vec2 p){ float a = 0.5, s = 0.0; for (int i = 0; i < 5; i++){ s += a * vnoise(p); p = mat2(1.6,1.2,-1.2,1.6) * p; a *= 0.5; } return s; }
`;

const SKY = /* glsl */ `
uniform vec3 uSun;
vec3 skyColor(vec3 d){
  float h = max(d.y, 0.0);
  float side = dot(normalize(vec3(d.x, 0.0, d.z) + 1e-5), normalize(vec3(uSun.x, 0.0, uSun.z)));
  float toSun = 0.5 + 0.5 * side;
  vec3 zenith = vec3(0.018, 0.040, 0.105);
  vec3 middle = mix(vec3(0.075, 0.130, 0.250), vec3(0.170, 0.190, 0.300), toSun);
  vec3 low = mix(vec3(0.200, 0.215, 0.310), vec3(1.050, 0.430, 0.160), pow(toSun, 2.6));
  vec3 c = mix(low, middle, smoothstep(0.0, 0.20, h));
  c = mix(c, zenith, smoothstep(0.12, 0.75, h));
  float s = max(dot(d, uSun), 0.0);
  c += vec3(1.0, 0.48, 0.18) * (0.55 * pow(s, 24.0) + 0.9 * pow(s, 220.0));
  return c;
}
`;

export function createSky() {
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: { uSun: { value: SUN }, uTime: { value: 0 } },
    vertexShader: 'varying vec3 vD; void main(){ vD = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `${NOISE}${SKY} varying vec3 vD; uniform float uTime;
      void main(){
        vec3 d = normalize(vD);
        vec3 c = skyColor(d);
        float s = dot(d, uSun);
        c += vec3(9.0, 4.6, 1.9) * smoothstep(0.99985, 0.99994, s);
        if (d.y > 0.015) {
          // High, thin cloud streaks catching the last light
          vec2 p = d.xz / (d.y + 0.09);
          float n = fbm(p * vec2(0.55, 1.5) + vec2(uTime * 0.002, 0.0));
          float streak = smoothstep(0.50, 0.86, n) * smoothstep(0.015, 0.14, d.y) * (1.0 - smoothstep(0.35, 0.95, d.y));
          float lit = pow(0.5 + 0.5 * s, 3.0);
          c = mix(c, mix(vec3(0.15, 0.17, 0.27), vec3(1.15, 0.50, 0.26), lit), streak * 0.62);
          // First stars overhead
          vec2 g = floor(d.xz / (1.0 + d.y) * 420.0);
          float star = step(0.9972, hash(g)) * smoothstep(0.35, 0.8, d.y);
          c += vec3(0.55, 0.62, 0.8) * star * hash(g + 7.0) * 0.7;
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
      uSun: { value: SUN }, uTime: { value: 0 }, uSea: { value: 0.3 },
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
        g += vec2(0.061, 0.031) * cos(dot(p, vec2(0.061, 0.031)) + uTime * 0.72) * 0.55;
        g += vec2(-0.043, 0.079) * cos(dot(p, vec2(-0.043, 0.079)) + uTime * 0.86) * 0.35;
        g *= 0.8 + 1.6 * uSea;
        float e = 0.35;
        vec2 q = p * 0.16 + vec2(uTime * 0.16, uTime * 0.10);
        vec2 r = p * 0.55 - vec2(uTime * 0.30, -uTime * 0.22);
        float a = fbm(q), b = vnoise(r);
        g += fine * 0.34 * vec2(fbm(q + vec2(e, 0.0)) - a, fbm(q + vec2(0.0, e)) - a) / e;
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
        float f0 = 0.02 + 0.98 * pow(1.0 - max(dot(n, v), 0.0), 5.0);
        float fres = mix(f0, min(f0, 0.62), smoothstep(200.0, 6000.0, dist));
        vec3 r = reflect(-v, n); r.y = abs(r.y) + rough * 0.35;
        vec3 deep = vec3(0.006, 0.020, 0.034) + vec3(0.010, 0.030, 0.036) * (0.5 + vH);
        vec3 c = mix(deep, skyColor(normalize(r)), fres);
        // Sun glitter
        vec3 h = normalize(v + uSun);
        float sp = pow(max(dot(n, h), 0.0), mix(420.0, 60.0, smoothstep(0.0, 4000.0, dist)));
        c += vec3(2.6, 1.15, 0.46) * sp * mix(1.6, 0.35, smoothstep(0.0, 5000.0, dist));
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
        float foam = smoothstep(5.0, 0.0, edge) * smoothstep(0.42, 0.75, fbm(vW.xz * 0.45 + uTime * 0.12));
        float caps = smoothstep(0.62, 0.95, fbm(vW.xz * 0.045 + uTime * 0.02) + 0.22 * vH + 0.25 * uSea - 0.12) * smoothstep(0.55, 0.8, vnoise(vW.xz * 0.8)) * fine * uSea;
        c = mix(c, vec3(0.42, 0.42, 0.47), clamp(foam * 0.55 + caps * 0.7, 0.0, 1.0));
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

export function softTexture(size = 128, lumps = 26, seed = 3) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const x = c.getContext('2d');
  let s = seed;
  const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
  for (let i = 0; i < lumps; i++) {
    const a = rnd() * Math.PI * 2;
    const d = Math.pow(rnd(), 0.7) * size * 0.24;
    const r = size * (0.10 + 0.17 * rnd());
    const cx = size / 2 + Math.cos(a) * d;
    const cy = size / 2 + Math.sin(a) * d;
    const g = x.createRadialGradient(cx, cy, 0, cx, cy, r);
    g.addColorStop(0, 'rgba(255,255,255,0.30)');
    g.addColorStop(0.5, 'rgba(255,255,255,0.12)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    x.fillStyle = g;
    x.fillRect(0, 0, size, size);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.NoColorSpace;
  return t;
}

// Loose cloud banks between 900 and 2100 m, so that falling through the air is visible.
export function createClouds(count = 90) {
  const g = new THREE.PlaneGeometry(1, 1);
  const geo = new THREE.InstancedBufferGeometry();
  geo.index = g.index;
  geo.setAttribute('position', g.attributes.position);
  geo.setAttribute('uv', g.attributes.uv);
  const at = [];
  let s = 77;
  const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
  for (let i = 0; i < count; i++) {
    const bank = Math.floor(i / 6);
    s = bank * 991 + 13; for (let k = 0; k < 4; k++) rnd();
    const a = rnd() * Math.PI * 2;
    const d = 260 + 4200 * rnd();
    const y = 900 + 1200 * rnd();
    s = i * 7919 + 101; for (let k = 0; k < 4; k++) rnd();
    at.push(Math.cos(a) * d + (rnd() - 0.5) * 620, y + (rnd() - 0.5) * 70, Math.sin(a) * d + (rnd() - 0.5) * 620, 240 + 380 * rnd());
  }
  geo.setAttribute('aAt', new THREE.InstancedBufferAttribute(new Float32Array(at), 4));
  geo.instanceCount = count;
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    uniforms: { uMap: { value: softTexture(256, 46, 11) }, uSun: { value: SUN } },
    vertexShader: `attribute vec4 aAt; varying vec2 vUv; varying vec3 vW; varying float vNear;
      void main(){ vUv = uv; vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]); vec3 up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
        vec3 w = aAt.xyz + (right * position.x * 1.7 + up * position.y * 0.62) * aAt.w; vW = w;
        vNear = smoothstep(20.0, 260.0, distance(aAt.xyz, cameraPosition));
        gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0); }`,
    fragmentShader: `${SKY} uniform sampler2D uMap; varying vec2 vUv; varying vec3 vW; varying float vNear;
      void main(){ float a = texture2D(uMap, vUv).r; a = smoothstep(0.08, 0.95, a);
        vec3 d = normalize(vW - cameraPosition); float s = 0.5 + 0.5 * dot(d, uSun);
        vec3 shade = vec3(0.13, 0.15, 0.24); vec3 lit = mix(vec3(0.34, 0.31, 0.39), vec3(1.15, 0.56, 0.32), pow(s, 2.5));
        vec3 c = mix(shade, lit, smoothstep(0.25, 0.85, vUv.y + (a - 0.5) * 0.4));
        float haze = 1.0 - exp(-distance(vW, cameraPosition) / 9000.0);
        c = mix(c, skyColor(vec3(d.x, max(d.y, 0.01), d.z)), haze);
        gl_FragColor = vec4(c, a * 0.5 * vNear * (1.0 - haze * 0.6)); }`,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 5;
  return mesh;
}
