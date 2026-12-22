// Thin lines with a constant width on screen: the autopilot's plan, the shove arrow, the wind.
import * as THREE from 'three';

function lineMaterial(additive) {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    uniforms: { uRes: { value: new THREE.Vector2(1, 1) }, uWidth: { value: 2 } },
    vertexShader: `attribute vec3 aNext; attribute vec2 aSide; attribute vec4 aCol; varying vec4 vC; varying float vS; uniform vec2 uRes; uniform float uWidth;
      void main(){ vC = aCol; vS = aSide.x;
        vec4 a = projectionMatrix * viewMatrix * vec4(position, 1.0); vec4 b = projectionMatrix * viewMatrix * vec4(aNext, 1.0);
        vec2 d = (b.xy / max(b.w, 0.01) - a.xy / max(a.w, 0.01)) * uRes * aSide.y; float l = length(d); d = l > 1e-5 ? d / l : vec2(1.0, 0.0);
        a.xy += vec2(-d.y, d.x) * aSide.x * uWidth / uRes * a.w; gl_Position = a; }`,
    fragmentShader: 'varying vec4 vC; varying float vS; void main(){ gl_FragColor = vec4(vC.rgb, vC.a * smoothstep(1.0, 0.55, abs(vS))); }',
  });
}

class Strip {
  constructor(count, additive) {
    this.count = count; // segments
    const n = count * 4;
    const g = new THREE.BufferGeometry();
    const make = (k) => new THREE.BufferAttribute(new Float32Array(n * k), k).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position', make(3)); g.setAttribute('aNext', make(3)); g.setAttribute('aSide', make(2)); g.setAttribute('aCol', make(4));
    const idx = [];
    for (let i = 0; i < count; i++) idx.push(i * 4, i * 4 + 1, i * 4 + 2, i * 4 + 2, i * 4 + 1, i * 4 + 3);
    g.setIndex(idx);
    this.geo = g;
    this.mesh = new THREE.Mesh(g, lineMaterial(additive));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 9;
  }

  set(i, a, b, ca, cb) {
    const { position: p, aNext: n, aSide: s, aCol: c } = this.geo.attributes;
    const o = i * 4;
    p.array.set([...a, ...a, ...b, ...b], o * 3);
    n.array.set([...b, ...b, ...a, ...a], o * 3);
    s.array.set([-1, 1, 1, 1, -1, -1, 1, -1], o * 2);
    c.array.set([...ca, ...ca, ...cb, ...cb], o * 4);
  }

  flush(res, width) {
    for (const k of ['position', 'aNext', 'aSide', 'aCol']) this.geo.attributes[k].needsUpdate = true;
    this.mesh.material.uniforms.uRes.value.copy(res);
    this.mesh.material.uniforms.uWidth.value = width;
  }
}

const RES = new THREE.Vector2();

function resample(p, n) {
  if (p.length < 2) return [];
  return Array.from({ length: n }, (_, i) => {
    const x = (i / (n - 1)) * (p.length - 1);
    const k = Math.min(p.length - 2, Math.floor(x));
    return [0, 1, 2].map((a) => p[k][a] + (p[k + 1][a] - p[k][a]) * (x - k));
  });
}

export class PlanLine {
  constructor() {
    this.s = new Strip(48 + 40, true);
    this.mesh = this.s.mesh;
    this.alpha = 0;
  }

  update(sim, camera, renderer, t, h) {
    const pts = sim.vehicle.wreck || sim.outcome ? [] : resample(sim.autopilot.plan(), 49);
    const show = pts.length > 1 && h > 14 ? 1 : 0;
    this.alpha += (show - this.alpha) * 0.08;
    this.mesh.visible = this.alpha > 0.02;
    if (!this.mesh.visible || !show) return;
    const col = (u) => {
      const dash = 0.55 + 0.45 * Math.sin((u * 34 - t * 3.2) * 2.4);
      return [0.55, 0.85, 1.25, this.alpha * dash * Math.min(1, u * 7) * 0.8];
    };
    for (let i = 0; i < 48; i++) this.s.set(i, pts[i], pts[i + 1], col(i / 48), col((i + 1) / 48));
    // Ring where it intends to touch down
    const e = pts.at(-1);
    const y = sim.env.deck.y + 0.25;
    const r = 9;
    for (let i = 0; i < 40; i++) {
      const a = (i / 40) * Math.PI * 2; const b = ((i + 1) / 40) * Math.PI * 2;
      const c = [0.55, 0.85, 1.25, this.alpha * 0.75];
      this.s.set(48 + i, [e[0] + Math.cos(a) * r, y, e[2] + Math.sin(a) * r], [e[0] + Math.cos(b) * r, y, e[2] + Math.sin(b) * r], c, c);
    }
    renderer.getDrawingBufferSize(RES);
    this.s.flush(RES, 1.7 * renderer.getPixelRatio());
  }
}

export class WindStreaks {
  constructor(n = 90) {
    this.s = new Strip(n, true);
    this.mesh = this.s.mesh;
    this.p = Array.from({ length: n }, () => ({ x: Math.random() * 2 - 1, y: Math.random() * 2 - 1, z: Math.random() * 2 - 1, k: Math.random() }));
  }

  update(dt, sim, camera, renderer) {
    const v = sim.vehicle;
    const c = [v.r[0], Math.max(14, v.r[1]), v.r[2]];
    const w = sim.env.windAt(c[1]);
    const speed = Math.hypot(w[0], w[2]);
    const a = Math.min(1, Math.max(0, (speed - 9) / 22));
    this.mesh.visible = a > 0.01;
    if (!this.mesh.visible) return;
    const R = 95;
    // Seen from the falling camera the air rushes upwards, so streaks live in world space around the rocket
    if (!this.last) this.last = c;
    const move = [c[0] - this.last[0], c[1] - this.last[1], c[2] - this.last[2]];
    this.last = c;
    const wrap = (x) => (x > 1 ? x - 2 : x < -1 ? x + 2 : x);
    this.p.forEach((q, i) => {
      q.x = wrap(q.x + (w[0] * dt - move[0]) / R);
      q.y = wrap(q.y + (w[1] * dt - (Math.abs(move[1]) > 60 ? 0 : move[1])) / R);
      q.z = wrap(q.z + (w[2] * dt - move[2]) / R);
      const at = [c[0] + q.x * R, Math.max(2, c[1] + q.y * R * 0.7), c[2] + q.z * R];
      const len = 0.16 + 0.22 * q.k;
      const tail = [at[0] - w[0] * len, at[1] + (v.v[1] < -30 ? 3 : 0), at[2] - w[2] * len];
      const f = a * 0.34 * (1 - Math.max(Math.abs(q.x), Math.abs(q.y), Math.abs(q.z)) ** 4);
      this.s.set(i, at, tail, [0.8, 0.86, 1.0, f], [0.8, 0.86, 1.0, 0]);
    });
    renderer.getDrawingBufferSize(RES);
    this.s.flush(RES, 1.1 * renderer.getPixelRatio());
  }
}
