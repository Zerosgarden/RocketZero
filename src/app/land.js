// Solid ground: a launch site by the sea at blue hour, and a dry salt lake in the evening sun.
import * as THREE from 'three';
import { discGeometry, groundMaterial } from './world.js';

const std = (color, roughness = 0.85, metalness = 0.1, extra = {}) => new THREE.MeshStandardMaterial({ color, roughness, metalness, ...extra });

function dice(seed) {
  let s = seed;
  return () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
}

// The landing mark, with burn marks from earlier visits
function padTexture(concrete) {
  const c = document.createElement('canvas');
  c.width = c.height = 2048;
  const x = c.getContext('2d');
  const rnd = dice(concrete ? 12 : 31);
  const M = 1024;
  const blot = (px, py, r, col) => { const g = x.createRadialGradient(px, py, 0, px, py, r); g.addColorStop(0, col); g.addColorStop(1, 'rgba(0,0,0,0)'); x.fillStyle = g; x.fillRect(px - r, py - r, 2 * r, 2 * r); };
  if (concrete) {
    x.fillStyle = '#6d6c69';
    x.beginPath(); x.arc(M, M, 1010, 0, 7); x.fill();
    x.save(); x.beginPath(); x.arc(M, M, 1010, 0, 7); x.clip();
    for (let i = 0; i < 700; i++) { const v = rnd() < 0.5 ? '20,20,22' : '170,166,158'; blot(rnd() * 2048, rnd() * 2048, 20 + rnd() * 110, `rgba(${v},${0.03 + rnd() * 0.07})`); }
    x.strokeStyle = 'rgba(25,25,27,0.55)'; x.lineWidth = 3;
    for (let k = 0; k <= 2048; k += 128) { x.beginPath(); x.moveTo(k, 0); x.lineTo(k, 2048); x.moveTo(0, k); x.lineTo(2048, k); x.stroke(); }
    x.restore();
  }
  const ink = concrete ? '#d9d6cc' : 'rgba(245,240,228,0.92)';
  const ring = (r, w) => { x.strokeStyle = ink; x.lineWidth = w; x.beginPath(); x.arc(M, M, r, 0, 7); x.stroke(); };
  ring(930, 26); ring(520, 16);
  x.fillStyle = concrete ? '#d8b24a' : ink;
  for (let k = 0; k < 4; k++) {
    x.save(); x.translate(M, M); x.rotate((k * Math.PI) / 2 + Math.PI / 4);
    x.beginPath(); x.moveTo(90, 0); x.lineTo(380, -66); x.lineTo(380, 66); x.closePath(); x.fill(); x.restore();
  }
  for (let i = 0; i < 90; i++) {
    const a = rnd() * 7; const r0 = 30 + rnd() * 200; const r1 = r0 + 120 + rnd() * 480;
    x.strokeStyle = `rgba(20,17,15,${0.03 + rnd() * 0.09})`; x.lineWidth = 6 + rnd() * 34;
    x.beginPath(); x.moveTo(M + Math.cos(a) * r0, M + Math.sin(a) * r0); x.lineTo(M + Math.cos(a) * r1, M + Math.sin(a) * r1); x.stroke();
  }
  blot(M, M, 620, 'rgba(16,14,13,0.62)');
  if (!concrete) { x.globalCompositeOperation = 'destination-out'; for (let i = 0; i < 260; i++) blot(rnd() * 2048, rnd() * 2048, 12 + rnd() * 60, `rgba(0,0,0,${0.1 + rnd() * 0.4})`); }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

function pad(radius, concrete) {
  const m = new THREE.Mesh(
    new THREE.CircleGeometry(radius, 96),
    new THREE.MeshStandardMaterial({ map: padTexture(concrete), roughness: 0.95, metalness: 0, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }),
  );
  m.rotation.x = -Math.PI / 2;
  m.position.y = 0.06;
  m.receiveShadow = true;
  m.renderOrder = 1;
  return m;
}

// Receives the rocket's shadow, since the ground itself is drawn by its own shader
function shadowCatcher() {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(420, 420), new THREE.ShadowMaterial({ opacity: 0.55, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1 }));
  m.rotation.x = -Math.PI / 2;
  m.position.y = 0.04;
  m.receiveShadow = true;
  return m;
}

// A ring of mountains around the lake, as real relief: it has to hold up from the ground and from above
function mountains() {
  const rnd = dice(17);
  const G = 64;
  const grid = Array.from({ length: G * G }, rnd);
  const at = (x, y) => grid[(((y % G) + G) % G) * G + (((x % G) + G) % G)];
  const noise = (x, y) => {
    const i = Math.floor(x); const j = Math.floor(y);
    let u = x - i; let v = y - j;
    u = u * u * (3 - 2 * u); v = v * v * (3 - 2 * v);
    return (at(i, j) * (1 - u) + at(i + 1, j) * u) * (1 - v) + (at(i, j + 1) * (1 - u) + at(i + 1, j + 1) * u) * v;
  };
  const step = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  const height = (x, z) => {
    let h = 0; let amp = 0.55; let f = 1 / 3900; let keep = 1;
    for (let o = 0; o < 5; o++) {
      const ridge = (1 - Math.abs(2 * noise(x * f + 9.3 + o * 7.1, z * f + 4.7 + o * 3.3) - 1)) ** 2;
      h += amp * ridge * keep; keep = 0.35 + 0.65 * ridge; amp *= 0.5; f *= 2.13;
    }
    const mass = step(0.18, 0.62, noise(x / 6100 + 21, z / 6100 + 2)); // passes and high groups
    const r = Math.hypot(x, z);
    return 1500 * (0.25 + 0.75 * mass) * h * step(9300, 13500, r) * (1 - 0.75 * step(17500, 26000, r)) * (1 - step(24000, 30000, r)) - 6;
  };
  const n = 560; const rows = 44; const pos = []; const idx = [];
  for (let j = 0; j <= rows; j++) {
    const r = 9200 + 21000 * (j / rows) ** 1.35;
    for (let i = 0; i < n; i++) {
      const a = ((i + (j % 2) / 2) / n) * Math.PI * 2;
      const x = Math.cos(a) * r; const z = Math.sin(a) * r;
      pos.push(x, height(x, z), z);
      if (j < rows) { const p = j * n + i; const q = j * n + ((i + 1) % n); idx.push(p, q, p + n, q, q + n, p + n); }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  const m = new THREE.Mesh(g, groundMaterial(2));
  m.frustumCulled = false;
  return m;
}

export function createDesert() {
  const g = new THREE.Group();
  const ground = new THREE.Mesh(discGeometry(5), groundMaterial(1));
  ground.frustumCulled = false;
  g.add(ground, mountains(), shadowCatcher(), pad(62, false));
  g.userData.ground = [ground];
  // A few trucks and containers, far enough away
  const rnd = dice(5);
  const mats = [std(0xc9c2b4), std(0x51606b), std(0x8a4a32), std(0x2d3136)];
  for (let i = 0; i < 9; i++) {
    const a = 2.0 + rnd() * 0.9; const d = 260 + rnd() * 90;
    const b = new THREE.Mesh(new THREE.BoxGeometry(12, 2.9, 2.6), mats[i % 4]);
    b.position.set(Math.cos(a) * d, 1.45, Math.sin(a) * d); b.rotation.y = rnd() * 3; b.castShadow = true;
    g.add(b);
  }
  return g;
}

export function createCoast() {
  const g = new THREE.Group();
  const ground = new THREE.Mesh(discGeometry(5), groundMaterial(0));
  ground.frustumCulled = false;
  g.add(ground, shadowCatcher(), pad(62, true));
  g.userData.ground = [ground];
  const steel = std(0x3b4148, 0.6, 0.5);
  const white = std(0xa9afb4, 0.7, 0.1);
  const lamp = new THREE.MeshBasicMaterial({ color: new THREE.Color(3.0, 2.5, 1.8) });
  const red = new THREE.MeshBasicMaterial({ color: new THREE.Color(3.2, 0.35, 0.2) });
  const box = (w, h, d, x, z, mat, y = h / 2) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat); m.position.set(x, y, z); m.castShadow = true; g.add(m); return m; };

  // Lights around the pad
  const lights = new THREE.InstancedMesh(new THREE.SphereGeometry(0.28, 8, 6), lamp, 36);
  const mx = new THREE.Matrix4();
  for (let i = 0; i < 36; i++) { const a = (i / 36) * Math.PI * 2; mx.setPosition(Math.cos(a) * 64, 0.3, Math.sin(a) * 64); lights.setMatrixAt(i, mx); }
  g.add(lights);
  for (const [a, d] of [[0.7, 150], [2.25, 150], [3.9, 150], [5.4, 150]]) {
    const x = Math.cos(a) * d; const z = Math.sin(a) * d;
    box(0.7, 26, 0.7, x, z, steel);
    const head = box(5, 1.6, 0.6, x, z, lamp, 26.5);
    head.rotation.y = -a + Math.PI / 2;
  }
  for (const a of [1.45, 4.6]) {
    const l = new THREE.PointLight(0xffe6c4, 9000, 420, 1.9);
    l.position.set(Math.cos(a) * 95, 34, Math.sin(a) * 95);
    g.add(l);
  }
  // Launch pad with towers, tanks and the assembly building, inland
  const tower = (x, z, h) => {
    for (const [dx, dz] of [[-3, -3], [3, -3], [3, 3], [-3, 3]]) box(0.6, h, 0.6, x + dx, z + dz, steel);
    for (let y = 8; y < h; y += 8) { box(6.4, 0.4, 6.4, x, z, steel, y); }
    box(0.35, 22, 0.35, x, z, white, h + 11);
    const l = new THREE.Mesh(new THREE.SphereGeometry(0.7, 10, 8), red); l.position.set(x, h + 22.5, z); g.add(l);
  };
  tower(-520, 330, 84); tower(-610, 270, 84); tower(-600, 390, 84);
  box(26, 74, 18, -565, 330, std(0x2a2f35, 0.7, 0.4));
  box(150, 92, 120, -1050, 760, white);
  box(60, 30, 90, -930, 640, std(0x5b636b));
  const windows = new THREE.InstancedMesh(new THREE.PlaneGeometry(5, 2.2), lamp, 60);
  const rnd = dice(23);
  const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2);
  for (let i = 0; i < 60; i++) { mx.compose(new THREE.Vector3(-974.4, 8 + Math.floor(rnd() * 12) * 6.6, 706 + rnd() * 108), q, new THREE.Vector3(1, 1, 1)); windows.setMatrixAt(i, mx); }
  g.add(windows);
  for (let i = 0; i < 4; i++) {
    const s = new THREE.Mesh(new THREE.SphereGeometry(11, 28, 18), white);
    s.position.set(-390 + i * 4, 13, 420 + i * 34); s.castShadow = true; g.add(s);
  }
  // Low scrub
  const bush = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1), std(0x141d16, 1, 0), 900);
  const p = new THREE.Vector3(); const sc = new THREE.Vector3(); const q0 = new THREE.Quaternion();
  for (let i = 0; i < 900; i++) {
    const a = rnd() * 7; const d = 125 + 900 * rnd() ** 1.4; const s = 0.8 + rnd() * 2.4;
    p.set(Math.cos(a) * d, s * 0.3, Math.sin(a) * d);
    if (p.x > 330) p.x = -p.x;
    mx.compose(p, q0, sc.set(s * 1.5, s, s * 1.4)); bush.setMatrixAt(i, mx);
  }
  g.add(bush);
  return g;
}

// Shows where the wind comes from, on every site
export class Windsock {
  constructor() {
    this.group = new THREE.Group();
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.14, 11, 10), std(0xb9bdc0, 0.5, 0.4));
    pole.position.y = 5.5; pole.castShadow = true;
    this.group.add(pole);
    this.parts = [];
    let parent = new THREE.Group();
    parent.position.y = 10.7;
    this.group.add(parent);
    this.head = parent;
    for (let i = 0; i < 5; i++) {
      const r0 = 0.72 - i * 0.09; const r1 = 0.72 - (i + 1) * 0.09; const L = 1.25;
      const geo = new THREE.CylinderGeometry(r1, r0, L, 18, 1, true); geo.rotateZ(-Math.PI / 2); geo.translate(L / 2, 0, 0);
      const m = new THREE.Mesh(geo, std(i % 2 ? 0xf1ede4 : 0xff6a24, 0.9, 0, { side: THREE.DoubleSide }));
      m.castShadow = true;
      const joint = new THREE.Group();
      joint.position.x = i ? L : 0.1;
      joint.add(m); parent.add(joint); this.parts.push(joint); parent = joint;
    }
  }

  update(wind, time) {
    const s = Math.hypot(wind[0], wind[2]);
    this.head.rotation.y = -Math.atan2(wind[2], wind[0]) + Math.sin(time * 1.7) * 0.05;
    const droop = 1.35 / (1 + (s / 6) ** 2);
    this.parts.forEach((p, i) => { p.rotation.z = -droop / (i ? 5 : 1.6) + Math.sin(time * (5 + s * 0.25) - i * 1.1) * 0.035 * Math.min(3, s / 6); });
  }
}
