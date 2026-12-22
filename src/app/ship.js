// The landing ship: a flat barge that holds its position by GPS.
import * as THREE from 'three';

function deckTexture() {
  const c = document.createElement('canvas');
  c.width = 1820; c.height = 1040; // 20 px per metre
  const x = c.getContext('2d');
  x.fillStyle = '#2b2e31';
  x.fillRect(0, 0, c.width, c.height);
  let s = 5;
  const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
  // Steel plates
  for (let i = 0; i < 14; i++) {
    for (let j = 0; j < 8; j++) {
      const v = 38 + rnd() * 12;
      x.fillStyle = `rgb(${v},${v + 2},${v + 4})`;
      x.fillRect(i * 130 + 1, j * 130 + 1, 128, 128);
    }
  }
  // Rust and scorch marks from earlier landings
  for (let i = 0; i < 260; i++) {
    const px = rnd() * c.width; const py = rnd() * c.height; const r = 8 + rnd() * 70;
    const g = x.createRadialGradient(px, py, 0, px, py, r);
    const rust = rnd() < 0.35;
    g.addColorStop(0, rust ? 'rgba(92,58,36,0.20)' : 'rgba(12,13,14,0.26)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    x.fillStyle = g; x.fillRect(px - r, py - r, 2 * r, 2 * r);
  }
  x.translate(c.width / 2, c.height / 2);
  const ring = (r, w, col) => { x.strokeStyle = col; x.lineWidth = w; x.beginPath(); x.arc(0, 0, r, 0, 7); x.stroke(); };
  ring(405, 16, '#c9c6bd');
  ring(262, 9, '#c9c6bd');
  // Target mark: four wedges pointing inwards
  x.fillStyle = '#d8b24a';
  for (let k = 0; k < 4; k++) {
    x.save(); x.rotate((k * Math.PI) / 2 + Math.PI / 4);
    x.beginPath(); x.moveTo(46, 0); x.lineTo(190, -34); x.lineTo(190, 34); x.closePath(); x.fill(); x.restore();
  }
  // Paint worn by fire
  x.globalCompositeOperation = 'source-over';
  const g = x.createRadialGradient(0, 0, 10, 0, 0, 330);
  g.addColorStop(0, 'rgba(14,13,12,0.62)'); g.addColorStop(0.5, 'rgba(18,17,16,0.30)'); g.addColorStop(1, 'rgba(0,0,0,0)');
  x.fillStyle = g; x.fillRect(-400, -400, 800, 800);
  for (let i = 0; i < 70; i++) {
    const a = rnd() * 7; const r0 = 40 + rnd() * 120; const r1 = r0 + 80 + rnd() * 240;
    x.strokeStyle = `rgba(16,15,14,${0.05 + rnd() * 0.10})`; x.lineWidth = 4 + rnd() * 16;
    x.beginPath(); x.moveTo(Math.cos(a) * r0, Math.sin(a) * r0); x.lineTo(Math.cos(a) * r1, Math.sin(a) * r1); x.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

export function createShip(p) {
  const ship = new THREE.Group();
  const L = p.deckLength;
  const W = p.deckWidth;
  const steel = new THREE.MeshStandardMaterial({ color: 0x24282c, roughness: 0.75, metalness: 0.35 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x101214, roughness: 0.85, metalness: 0.2 });
  const paint = new THREE.MeshStandardMaterial({ color: 0x8f959a, roughness: 0.6, metalness: 0.2 });
  const box = new THREE.MeshStandardMaterial({ color: 0x2c3a46, roughness: 0.7, metalness: 0.2 });
  const add = (geo, mat, x, y, z) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.castShadow = m.receiveShadow = true;
    ship.add(m);
    return m;
  };
  // Local origin: middle of the deck surface
  const top = new THREE.MeshStandardMaterial({ map: deckTexture(), roughness: 0.92, metalness: 0.08 });
  add(new THREE.BoxGeometry(L, 1.0, W), [steel, steel, top, dark, steel, steel], 0, -0.5, 0);
  add(new THREE.BoxGeometry(L - 1.5, 10, W - 16), steel, 0, -6, 0);
  add(new THREE.BoxGeometry(L - 7, 9, W - 24), dark, 0, -9.5, 0);
  for (let i = -5; i <= 5; i++) {
    for (const s of [-1, 1]) {
      const b = add(new THREE.BoxGeometry(0.5, 0.5, 9.5), steel, (i * L) / 11.5, -3.1, s * (W / 2 - 4.6));
      b.rotation.x = s * 0.62;
    }
  }
  // Equipment behind blast walls, on both short ends
  for (const s of [-1, 1]) {
    add(new THREE.BoxGeometry(0.4, 3.6, W * 0.62), paint, s * (L / 2 - 8.6), 1.8, 0);
    for (let k = -1; k <= 1; k++) {
      add(new THREE.BoxGeometry(5.6, 2.6, 6.4), box, s * (L / 2 - 4.6), 1.3, k * 9);
      for (let j = 0; j < 9; j++) add(new THREE.BoxGeometry(5.7, 2.3, 0.18), k === 0 ? steel : dark, s * (L / 2 - 4.6), 1.3, k * 9 - 2.8 + j * 0.7);
    }
    const mast = add(new THREE.CylinderGeometry(0.13, 0.2, 9, 8), paint, s * (L / 2 - 2.2), 4.5, s * 15);
    mast.castShadow = false;
    const dish = add(new THREE.SphereGeometry(1.25, 20, 14), paint, s * (L / 2 - 4.4), 3.9, 9);
    dish.castShadow = false;
  }
  // Edge lights
  const lamp = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.2, 1.75, 1.15) });
  const g = new THREE.SphereGeometry(0.16, 8, 6);
  const n = 40;
  const lamps = new THREE.InstancedMesh(g, lamp, n);
  const m = new THREE.Matrix4();
  for (let i = 0; i < n; i++) {
    const side = i < n / 2 ? -1 : 1;
    const k = (i % (n / 2)) / (n / 2 - 1);
    m.setPosition((k - 0.5) * (L - 1), 0.18, side * (W / 2 - 0.4));
    lamps.setMatrixAt(i, m);
  }
  ship.add(lamps);
  const flood = [];
  for (const s of [-1, 1]) {
    const l = new THREE.PointLight(0xffe2b8, 900, 90, 2);
    l.position.set(s * (L / 2 - 6), 8.5, s * 15);
    ship.add(l);
    flood.push(l);
  }
  return ship;
}
