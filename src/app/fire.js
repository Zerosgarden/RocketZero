// Exhaust, smoke, spray, sparks and the big bang.
import * as THREE from 'three';
import { smokeTexture } from './world.js';

const PLUME_VERT = /* glsl */ `
uniform float uTime, uLen, uWide, uPower; varying float vV; varying vec3 vN; varying vec3 vE; varying float vA;
void main(){
  float v = uv.y; float a = uv.x * 6.2831853; vV = v; vA = uv.x;
  float r = uWide * (0.50 + 1.25 * pow(max(v, 0.0), 0.55) + 0.55 * v);
  float wob = v * v * 0.55;
  vec2 sway = vec2(sin(uTime * 21.0 + v * 9.0) + 0.5 * sin(uTime * 37.0 + v * 17.0), cos(uTime * 18.0 + v * 8.0) + 0.5 * sin(uTime * 33.0 - v * 15.0)) * wob * 0.42;
  r *= 1.0 + 0.10 * v * sin(a * 3.0 + uTime * 26.0 + v * 14.0);
  vec3 p = vec3(cos(a) * r + sway.x, -v * uLen, sin(a) * r + sway.y);
  vec4 e = modelViewMatrix * vec4(p, 1.0);
  vN = normalize(normalMatrix * vec3(cos(a), 0.12, sin(a))); vE = normalize(-e.xyz);
  gl_Position = projectionMatrix * e;
}`;

const PLUME_FRAG = /* glsl */ `
uniform float uTime, uPower, uCore, uCut, uLen; varying float vV; varying vec3 vN; varying vec3 vE; varying float vA;
float h(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float n(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f); return mix(mix(h(i), h(i+vec2(1,0)), f.x), mix(h(i+vec2(0,1)), h(i+vec2(1,1)), f.x), f.y); }
void main(){
  float face = abs(dot(normalize(vN), normalize(vE)));
  float body = pow(face, mix(1.7, 2.6, uCore));
  float rip = n(vec2(vA * 9.0, vV * uLen * 0.34 - uTime * 24.0)) * 0.6 + n(vec2(vA * 22.0, vV * uLen * 0.9 - uTime * 46.0)) * 0.4;
  float fade = pow(max(1.0 - vV, 0.0), mix(1.25, 1.9, uCore)) * smoothstep(0.0, 0.012, vV + 0.004);
  float tail = mix(1.0, smoothstep(0.12, 0.72, rip + (0.72 - vV)), smoothstep(0.08, 0.5, vV));
  vec3 outer = mix(vec3(2.1, 0.86, 0.24), vec3(1.15, 0.26, 0.05), smoothstep(0.0, 0.7, vV));
  vec3 core = mix(vec3(5.2, 3.9, 2.4), vec3(3.4, 1.55, 0.46), smoothstep(0.0, 0.5, vV));
  // Shock diamonds: brighter knots close to the nozzle
  float knots = 1.0 + 0.55 * uCore * exp(-vV * 7.0) * cos(vV * uLen * 2.1);
  vec3 c = mix(outer, core, uCore) * knots;
  float a = body * fade * tail * uPower * mix(0.62, 0.95, uCore);
  if (vV * uLen > uCut) a *= exp(-(vV * uLen - uCut) * 1.6);
  gl_FragColor = vec4(c * a, 1.0);
}`;

function plume(core) {
  const geo = new THREE.CylinderGeometry(1, 1, 1, 40, 48, true);
  return new THREE.Mesh(geo, new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    uniforms: { uTime: { value: 0 }, uLen: { value: 30 }, uWide: { value: core ? 0.5 : 1.0 }, uPower: { value: 0 }, uCore: { value: core ? 1 : 0 }, uCut: { value: 1e4 } },
    vertexShader: PLUME_VERT, fragmentShader: PLUME_FRAG,
  }));
}

const MAX = 1400;

// One particle pool. Kinds differ by colour, growth and lifetime only.
class Particles {
  constructor(scene, additive) {
    this.n = 0;
    this.items = [];
    const geo = new THREE.BufferGeometry();
    this.pos = new Float32Array(MAX * 3);
    this.col = new Float32Array(MAX * 4);
    this.size = new Float32Array(MAX * 2);
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aCol', new THREE.BufferAttribute(this.col, 4).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aSize', new THREE.BufferAttribute(this.size, 2).setUsage(THREE.DynamicDrawUsage));
    this.geo = geo;
    this.mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      uniforms: { uMap: { value: smokeTexture(128, additive ? 5 : 21) }, uScale: { value: 800 } },
      vertexShader: `attribute vec4 aCol; attribute vec2 aSize; varying vec4 vC; varying float vR; uniform float uScale;
        void main(){ vC = aCol; vR = aSize.y; vec4 e = modelViewMatrix * vec4(position, 1.0); gl_PointSize = min(aSize.x * uScale / max(-e.z, 0.5), 900.0); gl_Position = projectionMatrix * e; }`,
      fragmentShader: `uniform sampler2D uMap; varying vec4 vC; varying float vR;
        void main(){ vec2 p = gl_PointCoord - 0.5; float s = sin(vR), c = cos(vR); p = mat2(c, -s, s, c) * p + 0.5; float a = texture2D(uMap, p).r; gl_FragColor = vec4(vC.rgb, vC.a * a); }`,
    });
    this.points = new THREE.Points(geo, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = additive ? 8 : 7;
    scene.add(this.points);
  }

  add(o) {
    if (this.items.length >= MAX) this.items.shift();
    this.items.push({ age: 0, rot: Math.random() * 6.28, spin: (Math.random() - 0.5) * 0.8, drag: 1.2, rise: 0, fall: 0, ...o });
  }

  update(dt, wind) {
    this.items = this.items.filter((q) => (q.age += dt) < q.life);
    let i = 0;
    for (const q of this.items) {
      const k = Math.exp(-q.drag * dt);
      q.v[0] = wind[0] * q.windy + (q.v[0] - wind[0] * q.windy) * k;
      q.v[2] = wind[2] * q.windy + (q.v[2] - wind[2] * q.windy) * k;
      q.v[1] = q.rise + (q.v[1] - q.rise) * k - q.fall * dt;
      q.p[0] += q.v[0] * dt; q.p[1] += q.v[1] * dt; q.p[2] += q.v[2] * dt;
      if (q.floor !== undefined && q.p[1] < q.floor) { q.p[1] = q.floor; q.v[1] = Math.abs(q.v[1]) * 0.15; }
      const u = q.age / q.life;
      this.pos.set(q.p, i * 3);
      const f = Math.min(1, u * 9) * (1 - u) ** 1.4 * q.a;
      const w = q.cool ? Math.min(1, u * 2.4) : 0;
      this.col[i * 4] = q.c[0] + (q.cool ? (q.cool[0] - q.c[0]) * w : 0);
      this.col[i * 4 + 1] = q.c[1] + (q.cool ? (q.cool[1] - q.c[1]) * w : 0);
      this.col[i * 4 + 2] = q.c[2] + (q.cool ? (q.cool[2] - q.c[2]) * w : 0);
      this.col[i * 4 + 3] = f;
      this.size[i * 2] = q.s0 + (q.s1 - q.s0) * Math.sqrt(u);
      this.size[i * 2 + 1] = q.rot + q.spin * q.age;
      i += 1;
    }
    this.geo.setDrawRange(0, i);
    for (const k of ['position', 'aCol', 'aSize']) this.geo.attributes[k].needsUpdate = true;
  }
}

const r1 = () => Math.random() * 2 - 1;

export class Fire {
  constructor(scene, rocket) {
    this.scene = scene;
    this.plumes = rocket.nozzles.map((n) => {
      const outer = plume(false);
      const core = plume(true);
      for (const m of [outer, core]) { m.position.y = -0.35 - rocket.p.gimbalPivot; m.frustumCulled = false; m.renderOrder = 6; n.add(m); }
      return { outer, core, on: 0 };
    });
    this.light = new THREE.PointLight(0xff9a4a, 0, 700, 1.7);
    scene.add(this.light);
    this.smoke = new Particles(scene, false);
    this.glow = new Particles(scene, true);
    this.debris = [];
    this.time = 0;
    this.flash = 0;
  }

  update(dt, sim, model) {
    this.time += dt;
    const { vehicle: v, env } = sim;
    const wind = env.windAt(Math.max(10, v.r[1]));
    const base = v.point([0, 0, 0]);
    const below = env.surface(base[0], base[2]);
    const gap = Math.max(0.2, base[1] - below);
    const wet = !env.onDeck(base[0], base[2]);
    let total = 0;
    v.engines.forEach((e, i) => {
      const P = this.plumes[i];
      const want = v.wreck ? 0 : e.thrust / v.p.thrustSL;
      P.on += (want - P.on) * Math.min(1, dt * 18);
      total += P.on;
      const flick = 0.93 + 0.07 * Math.sin(this.time * 61 + i) + 0.05 * r1();
      for (const m of [P.outer, P.core]) {
        const u = m.material.uniforms;
        m.visible = P.on > 0.01;
        u.uTime.value = this.time + i * 3;
        u.uPower.value = Math.min(1.15, P.on * 1.5) * flick;
        u.uLen.value = (m === P.core ? 17 : 34) * (0.45 + 0.75 * P.on);
        u.uCut.value = gap;
      }
    });
    this.power = total;
    this.flash *= Math.exp(-dt * 2.8);
    const lit = Math.min(gap * 0.4, 9);
    const close = Math.min(1, 0.10 + gap / 26); // near the deck the light source is a small spot, not a long flame
    this.light.position.set(base[0], base[1] - lit, base[2]);
    this.light.intensity = 24000 * close * total * (0.94 + 0.06 * r1()) + this.flash * 1.5e5;

    // Exhaust hitting deck or water
    const reach = 46;
    if (total > 0.02 && gap < reach && !v.wreck) {
      const k = (1 - gap / reach) * Math.min(1.4, total);
      const n = k * 260 * dt;
      for (let j = 0; j < n + Math.random() - 0.5; j++) {
        const a = Math.random() * 6.283;
        const sp = 16 + 34 * Math.random();
        const warm = Math.random() < 0.30 * k && gap < 22;
        this.smoke.add({
          p: [base[0] + Math.cos(a) * 3, below + 0.6 + Math.random(), base[2] + Math.sin(a) * 3],
          v: [Math.cos(a) * sp, 1.5 + 5 * Math.random(), Math.sin(a) * sp], drag: 1.5, windy: 0.9, rise: 1.6, floor: below + 0.4,
          life: 2.2 + 2.4 * Math.random(), s0: 3, s1: 15 + 12 * Math.random(), a: wet ? 0.30 : 0.24,
          c: warm ? [0.95, 0.44, 0.17] : wet ? [0.40, 0.33, 0.33] : [0.34, 0.26, 0.23], cool: wet ? [0.17, 0.175, 0.24] : [0.105, 0.105, 0.15],
        });
      }
    }
    // Leaking propellant trails away as mist
    if (v.leak > 0 && v.prop > 0 && !v.wreck) {
      const p = v.point([1.9, 9, 0]);
      for (let j = 0; j < 90 * dt + Math.random() - 0.5; j++) {
        this.smoke.add({ p: [...p], v: [v.v[0] + wind[0] + r1() * 3, v.v[1] * 0.55 + r1() * 3, v.v[2] + wind[2] + r1() * 3], drag: 0.9, windy: 1, life: 1.1, s0: 0.5, s1: 7, a: 0.22, c: [0.80, 0.80, 0.86] });
      }
    }
    // Cold gas
    if (!v.wreck && (Math.abs(v.rcs[0]) + Math.abs(v.rcs[1]) + Math.abs(v.rcs[2])) > 0.3) {
      const s = v.rcs[2] > 0 ? 1 : -1;
      const p = v.point([s * 2.2, v.p.rcsHeight, Math.sign(v.rcs[0]) * 0.4]);
      this.smoke.add({ p, v: [v.v[0] + s * 26, v.v[1], v.v[2] - v.rcs[0] * 20], drag: 2, windy: 0.6, life: 0.35, s0: 0.35, s1: 3.2, a: 0.42, c: [0.86, 0.88, 0.94] });
    }

    this.updateDebris(dt, env);
    const w = [wind[0], 0, wind[2]];
    this.smoke.update(dt, w);
    this.glow.update(dt, w);
  }

  explode(sim, model) {
    const v = sim.vehicle;
    const sea = v.wreck.how === 'sea' && !sim.env.onDeck(v.r[0], v.r[2]);
    const at = v.point([0, 6, 0]);
    const floor = sea ? 0 : sim.env.surface(at[0], at[2]);
    const big = Math.min(1, 0.35 + v.prop / 2500);
    this.flash = big * (sea ? 0.5 : 1);
    for (let i = 0; i < 54 * big; i++) {
      const a = Math.random() * 6.283; const up = Math.random(); const sp = (10 + 34 * Math.random()) * big;
      this.glow.add({ p: [at[0] + r1() * 3, Math.max(floor + 1, at[1] - 4 + r1() * 4), at[2] + r1() * 3], v: [Math.cos(a) * sp * (1 - 0.4 * up), up * sp * 0.9, Math.sin(a) * sp * (1 - 0.4 * up)], drag: 2.1, windy: 0.5, rise: 5, floor: floor + 0.5,
        life: 0.45 + 1.15 * Math.random(), s0: 4, s1: 12 + 15 * Math.random(), a: 0.5, c: [1.5, 0.60, 0.15], cool: [0.42, 0.06, 0.01] });
    }
    for (let i = 0; i < 120 * big; i++) {
      const a = Math.random() * 6.283; const sp = 6 + 26 * Math.random();
      this.smoke.add({ p: [at[0] + r1() * 4, Math.max(floor + 1, at[1] + r1() * 6), at[2] + r1() * 4], v: [Math.cos(a) * sp, 4 + 16 * Math.random(), Math.sin(a) * sp], drag: 1.1, windy: 1, rise: 3.5, floor: floor + 0.5,
        life: 3 + 5 * Math.random(), s0: 5, s1: 24 + 26 * Math.random(), a: sea ? 0.34 : 0.62, c: sea ? [0.46, 0.38, 0.40] : [0.46, 0.17, 0.06], cool: sea ? [0.20, 0.21, 0.28] : [0.030, 0.030, 0.040] });
    }
    if (sea) {
      for (let i = 0; i < 150; i++) {
        const a = Math.random() * 6.283; const sp = 2 + 12 * Math.random();
        this.smoke.add({ p: [at[0] + Math.cos(a) * 3, 0.5, at[2] + Math.sin(a) * 3], v: [Math.cos(a) * sp, 16 + 34 * Math.random(), Math.sin(a) * sp], drag: 0.35, windy: 0.3, fall: 14, life: 2 + 2 * Math.random(), s0: 1.5, s1: 9, a: 0.36, c: [0.44, 0.42, 0.50] });
      }
    }
    // The tube breaks into pieces that keep the speed it had
    const mat = model.group.children[0].material;
    const dark = model.group.children[2].material;
    const R = v.p.diameter / 2;
    const cuts = [0, 7, 15, 24, 33, v.p.length];
    for (let i = 0; i < cuts.length - 1; i++) {
      const len = cuts[i + 1] - cuts[i];
      const m = new THREE.Mesh(new THREE.CylinderGeometry(R, R, len, 28, 1, true), i === 4 ? dark : mat);
      m.material.side = THREE.DoubleSide;
      const p = v.point([0, cuts[i] + len / 2, 0]);
      m.position.set(...p); m.quaternion.set(...v.q); m.castShadow = true;
      this.scene.add(m);
      const vel = v.pointVelocity([0, cuts[i] + len / 2, 0]);
      const blast = 5 + 9 * big;
      this.debris.push({ m, v: [vel[0] * 0.6 + r1() * blast, vel[1] * 0.35 + (3 + 9 * Math.random()) * big, vel[2] * 0.6 + r1() * blast], w: new THREE.Vector3(r1(), r1() * 0.4, r1()).multiplyScalar(1.6), len });
    }
  }

  updateDebris(dt, env) {
    const q = new THREE.Quaternion();
    for (const d of this.debris) {
      const p = d.m.position;
      d.v[1] -= 9.81 * dt;
      p.x += d.v[0] * dt; p.y += d.v[1] * dt; p.z += d.v[2] * dt;
      const deck = env.onDeck(p.x, p.z);
      const axis = new THREE.Vector3(0, 1, 0).applyQuaternion(d.m.quaternion);
      const half = Math.abs(axis.y) * d.len * 0.5 + 1.85 * Math.sqrt(Math.max(0, 1 - axis.y * axis.y));
      if (deck && p.y - half < env.deck.y && p.y > env.deck.y - 4) {
        p.y = env.deck.y + half;
        d.v[1] = Math.abs(d.v[1]) * 0.18;
        d.v[0] *= 1 - 2.5 * dt; d.v[2] *= 1 - 2.5 * dt;
        // Lies down
        const flat = new THREE.Vector3(axis.x, 0, axis.z);
        if (flat.lengthSq() < 0.01) flat.set(1, 0, 0);
        d.w.copy(axis).cross(flat.normalize()).multiplyScalar(1.6);
      } else if (p.y < 0) {
        d.v[1] += (9.81 + 1.5 - d.v[1] * 1.8 - 0.9) * dt; d.v[0] *= 1 - 1.5 * dt; d.v[2] *= 1 - 1.5 * dt; d.w.multiplyScalar(1 - 1.2 * dt);
        if (p.y < -3) d.v[1] += 4 * dt;
      }
      const a = d.w.length() * dt;
      if (a > 1e-6) d.m.quaternion.premultiply(q.setFromAxisAngle(d.w.clone().normalize(), a));
    }
  }

  reset() {
    for (const d of this.debris) { this.scene.remove(d.m); d.m.geometry.dispose(); }
    this.debris = [];
    this.smoke.items = [];
    this.glow.items = [];
    this.flash = 0;
  }
}
