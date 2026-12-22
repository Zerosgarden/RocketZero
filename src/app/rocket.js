// The rocket model. Its moving parts show the real state of the simulated vehicle.
import * as THREE from 'three';
import { FIN_AZIMUTH, LEG_AZIMUTH } from '../core/vehicle.js';

function skinTexture() {
  const w = 1024; const h = 2048;
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const x = c.getContext('2d');
  let s = 9;
  const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
  x.fillStyle = '#dcdcd8';
  x.fillRect(0, 0, w, h);
  // Soot from flying through its own exhaust: heavy at the bottom, a cleaner band where the cold tank froze the skin
  const g = x.createLinearGradient(0, h, 0, 0);
  g.addColorStop(0, 'rgba(24,22,21,0.93)');
  g.addColorStop(0.10, 'rgba(34,31,29,0.84)');
  g.addColorStop(0.34, 'rgba(58,54,51,0.66)');
  g.addColorStop(0.385, 'rgba(88,84,80,0.44)');
  g.addColorStop(0.40, 'rgba(150,146,141,0.16)');
  g.addColorStop(0.78, 'rgba(150,146,141,0.12)');
  g.addColorStop(0.80, 'rgba(96,92,88,0.40)');
  g.addColorStop(1, 'rgba(66,62,59,0.55)');
  x.fillStyle = g;
  x.fillRect(0, 0, w, h);
  for (let i = 0; i < 900; i++) {
    const px = rnd() * w; const py = rnd() * h; const len = 60 + rnd() * 420; const lw = 1 + rnd() * 9;
    const dark = rnd() < 0.62;
    const gg = x.createLinearGradient(0, py, 0, py - len);
    gg.addColorStop(0, dark ? `rgba(26,23,21,${0.05 + rnd() * 0.13})` : `rgba(236,234,229,${0.03 + rnd() * 0.08})`);
    gg.addColorStop(1, 'rgba(0,0,0,0)');
    x.fillStyle = gg;
    x.fillRect(px, py - len, lw, len);
  }
  // Weld seams
  for (let y = 0; y < h; y += 76) { x.fillStyle = 'rgba(20,20,22,0.16)'; x.fillRect(0, y, w, 2); x.fillStyle = 'rgba(255,255,255,0.10)'; x.fillRect(0, y + 2, w, 1); }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
}

function gridFin(mat) {
  // Frame with a diagonal lattice; x = radial, z = tangential
  const parts = [];
  const bar = (len, wid, x, z, rot) => {
    const b = new THREE.BoxGeometry(len, 0.3, wid);
    b.rotateY(rot); b.translate(x, 0, z);
    parts.push(b);
  };
  const L = 2.15; const W = 1.65;
  bar(L, 0.07, L / 2, W / 2, 0); bar(L, 0.07, L / 2, -W / 2, 0);
  bar(W, 0.07, 0.03, 0, Math.PI / 2); bar(W, 0.07, L, 0, Math.PI / 2);
  const n = 7;
  for (let k = -n; k <= n; k++) {
    for (const dir of [1, -1]) {
      // Lines z = dir * (x - c) clipped to the frame
      const c0 = (k / n) * (L + W) * 0.5 + L / 2;
      let x0 = Math.max(0, c0 - W / 2); let x1 = Math.min(L, c0 + W / 2);
      if (x1 - x0 < 0.08) continue;
      const len = (x1 - x0) * Math.SQRT2;
      bar(len, 0.035, (x0 + x1) / 2, dir * ((x0 + x1) / 2 - c0), dir > 0 ? -Math.PI / 4 : Math.PI / 4);
      x0 = x1;
    }
  }
  const g = mergeBoxes(parts);
  const m = new THREE.Mesh(g, mat);
  m.castShadow = true;
  return m;
}

function mergeBoxes(list) {
  const pos = []; const nor = []; const idx = [];
  for (const g of list) {
    const o = pos.length / 3;
    pos.push(...g.attributes.position.array);
    nor.push(...g.attributes.normal.array);
    for (const i of g.index.array) idx.push(i + o);
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  out.setIndex(idx);
  return out;
}

const Y = new THREE.Vector3(0, 1, 0);

export class RocketModel {
  constructor(p) {
    this.p = p;
    this.group = new THREE.Group();
    const R = p.diameter / 2;
    const skin = new THREE.MeshStandardMaterial({ map: skinTexture(), roughness: 0.46, metalness: 0.12 });
    const carbon = new THREE.MeshStandardMaterial({ color: 0x141518, roughness: 0.5, metalness: 0.25 });
    const metal = new THREE.MeshStandardMaterial({ color: 0x57534f, roughness: 0.42, metalness: 0.85 });
    const bell = new THREE.MeshStandardMaterial({ color: 0x3a342f, roughness: 0.36, metalness: 0.9, side: THREE.DoubleSide });
    this.hot = new THREE.MeshStandardMaterial({ color: 0x3a342f, roughness: 0.36, metalness: 0.9, side: THREE.DoubleSide, emissive: 0xff5a1c, emissiveIntensity: 0 });
    const add = (geo, mat, y = 0, parent = this.group) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.y = y;
      m.castShadow = m.receiveShadow = true;
      parent.add(m);
      return m;
    };
    const top = p.length;
    const inter = 5.6;
    add(new THREE.CylinderGeometry(R, R, top - inter - 1.4, 64, 1, true), skin, (top - inter + 1.4) / 2);
    add(new THREE.CylinderGeometry(R + 0.03, R - 0.05, 1.5, 64), carbon, 0.95);
    // Interstage: an open carbon tube at the top
    const tube = new THREE.MeshStandardMaterial({ color: 0x17181b, roughness: 0.55, metalness: 0.2, side: THREE.DoubleSide });
    add(new THREE.CylinderGeometry(R + 0.02, R + 0.02, inter, 64, 1, true), tube, top - inter / 2);
    add(new THREE.SphereGeometry(R * 0.97, 32, 12, 0, 7, 0, Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x74767a, roughness: 0.5, metalness: 0.5 }), top - inter - 0.4);
    add(new THREE.TorusGeometry(R + 0.03, 0.05, 8, 64), metal, top).rotation.x = Math.PI / 2;
    add(new THREE.TorusGeometry(R + 0.03, 0.045, 8, 64), carbon, top - inter).rotation.x = Math.PI / 2;
    // Cable duct along the side
    const duct = add(new THREE.BoxGeometry(0.32, top - inter - 3, 0.18), carbon, (top - inter) / 2 + 1);
    duct.position.x = Math.cos(0.4) * (R + 0.05);
    duct.position.z = Math.sin(0.4) * (R + 0.05);
    duct.rotation.y = -0.4 + Math.PI / 2;
    // Thruster pods
    for (const a of [Math.PI / 4, (5 * Math.PI) / 4]) {
      const pod = add(new THREE.BoxGeometry(0.4, 0.9, 0.7), metal, p.rcsHeight - 0.6);
      pod.position.x = Math.cos(a) * (R + 0.1); pod.position.z = Math.sin(a) * (R + 0.1); pod.rotation.y = -a;
    }

    // Nine engines; the centre one and two of the ring are used for landing
    const prof = [[0.13, 1.15], [0.12, 0.98], [0.2, 0.75], [0.31, 0.42], [0.4, 0.05], [0.46, -0.35]].map(([r, y]) => new THREE.Vector2(r, y - p.gimbalPivot));
    const nozzle = new THREE.LatheGeometry(prof, 32);
    this.nozzles = [];
    const place = (x, z, mat) => {
      const pivot = new THREE.Group();
      pivot.position.set(x, p.gimbalPivot, z);
      const m = new THREE.Mesh(nozzle, mat);
      m.castShadow = true;
      pivot.add(m);
      this.group.add(pivot);
      return pivot;
    };
    this.nozzles.push(place(0, 0, this.hot));
    const ring = p.engineX[1];
    for (let k = 0; k < 8; k++) {
      const a = (k * Math.PI) / 4;
      const landing = k === 0 || k === 4;
      const n = place(Math.cos(a) * ring, Math.sin(a) * ring, landing ? this.hot : bell);
      if (k === 0) this.nozzles[1] = n;
      if (k === 4) this.nozzles[2] = n;
    }

    // Grid fins
    this.fins = FIN_AZIMUTH.map((a) => {
      const arm = new THREE.Group();
      arm.position.set(Math.cos(a) * R, p.finHeight, Math.sin(a) * R);
      arm.rotation.y = -a;
      const turn = new THREE.Group();
      const f = gridFin(metal);
      f.position.x = 0.35;
      const stub = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.18, 0.5, 12), metal);
      stub.rotation.z = Math.PI / 2; stub.position.x = 0.15;
      turn.add(f, stub);
      arm.add(turn);
      this.group.add(arm);
      return turn;
    });

    // Legs: hinge near the engines, folded up against the tube
    this.hinge = new THREE.Vector3(R - 0.05, 0.9, 0);
    const dx = p.footRadius - this.hinge.x;
    const dy = -p.legDrop - this.hinge.y;
    this.legLength = Math.hypot(dx, dy);
    this.legOpen = -(Math.PI / 2 + Math.atan2(-dy, dx)); // from straight up to fully out
    this.legs = LEG_AZIMUTH.map((a) => {
      const base = new THREE.Group();
      base.rotation.y = -a;
      const swing = new THREE.Group();
      swing.position.copy(this.hinge);
      const shape = new THREE.Shape();
      const Lg = this.legLength;
      shape.moveTo(-1.05, 0); shape.lineTo(1.05, 0); shape.lineTo(0.62, Lg * 0.62); shape.lineTo(0.3, Lg * 0.985); shape.lineTo(-0.3, Lg * 0.985); shape.lineTo(-0.62, Lg * 0.62); shape.closePath();
      const geo = new THREE.ExtrudeGeometry(shape, { depth: 0.2, bevelEnabled: true, bevelSize: 0.07, bevelThickness: 0.07, bevelSegments: 2 });
      geo.rotateY(Math.PI / 2); // plate faces outwards
      geo.translate(-0.02, 0, 0);
      const leg = new THREE.Mesh(geo, carbon);
      leg.castShadow = leg.receiveShadow = true;
      const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.62, 0.22, 20), metal);
      foot.position.y = Lg;
      foot.castShadow = true;
      swing.add(leg, foot);
      const strut = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.17, 1, 12), metal);
      strut.castShadow = true;
      base.add(swing, strut);
      this.group.add(base);
      return { base, swing, strut, foot };
    });
    this.strutTop = new THREE.Vector3(R, 7.6, 0);
    this.a = new THREE.Vector3();
    this.b = new THREE.Vector3();
  }

  update(vehicle, env) {
    const b = vehicle.point([0, 0, 0]);
    this.group.position.set(b[0], b[1], b[2]);
    this.group.quaternion.set(...vehicle.q);

    vehicle.engines.forEach((e, i) => {
      // Thrust points along (gx, 1, gz), so the bell points the other way
      this.nozzles[i].rotation.set(e.gz, 0, -e.gx);
    });
    const heat = Math.max(...vehicle.engines.map((e) => e.c * (e.thrust > 0 ? 1 : 0)));
    this.hot.emissiveIntensity += (heat * 2.4 - this.hot.emissiveIntensity) * 0.05;
    vehicle.fins.forEach((f, i) => { this.fins[i].rotation.x = f.d; });

    const t = vehicle.legDeploy;
    const open = t * t * (3 - 2 * t);
    this.legs.forEach((l, i) => {
      let give = 0;
      if (t >= 1) {
        const f = vehicle.point(vehicle.foot(i));
        if (env.onDeck(f[0], f[2])) give = Math.max(0, Math.min(1.4, env.surface(f[0], f[2]) - f[1]));
      }
      const ang = this.legOpen * open + give / this.legLength;
      l.swing.rotation.z = ang;
      l.foot.rotation.z = -ang;
      // Telescopic strut between tube and leg
      const reach = this.legLength * 0.78;
      this.a.copy(this.strutTop);
      if (open < 0.02) { l.strut.visible = false; return; }
      l.strut.visible = true;
      this.b.set(this.hinge.x - Math.sin(ang) * reach, this.hinge.y + Math.cos(ang) * reach, 0);
      const d = this.b.clone().sub(this.a);
      l.strut.scale.y = d.length();
      l.strut.position.copy(this.a).addScaledVector(d, 0.5);
      l.strut.quaternion.setFromUnitVectors(Y, d.normalize());
    });
  }
}
