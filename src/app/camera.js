// Camera work: one automatic director and three fixed views. Also handles dragging.
import * as THREE from 'three';

export const SHOVE_MAX = 420e3; // newtons, held for 0.35 s

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

export class Director {
  constructor(camera, canvas) {
    this.camera = camera;
    this.canvas = canvas;
    this.mode = 'auto';
    this.turn = 0; // user's orbit
    this.lift = 0;
    this.zoom = 1;
    this.shake = 0;
    this.time = 0;
    this.look = V(0, 0, 0);
    this.grab = null;
    this.onShove = null;
    this.arrow = document.getElementById('pull');
    this.bind();
  }

  restart() { this.cut = true; this.time = 0; }

  bind() {
    const c = this.canvas;
    let last = null;
    const at = (e) => [e.clientX, e.clientY];
    c.addEventListener('pointerdown', (e) => {
      c.setPointerCapture(e.pointerId);
      const hit = this.near(e.clientX, e.clientY);
      if (hit) this.grab = { ...hit, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY };
      last = at(e);
    });
    c.addEventListener('pointermove', (e) => {
      if (!last) { c.classList.toggle('shove', Boolean(this.near(e.clientX, e.clientY))); return; }
      if (this.grab) { this.grab.x = e.clientX; this.grab.y = e.clientY; this.drawArrow(); return; }
      this.turn -= (e.clientX - last[0]) * 0.005;
      this.lift = Math.max(-0.5, Math.min(1.1, this.lift + (e.clientY - last[1]) * 0.004));
      last = at(e);
    });
    const end = () => {
      if (this.grab) {
        const { dir, strength } = this.pull();
        if (strength > 0.08) this.onShove?.(dir, strength);
        this.grab = null;
        this.arrow.toggleAttribute('hidden', true);
      }
      last = null;
    };
    c.addEventListener('pointerup', end);
    c.addEventListener('pointercancel', () => { this.grab = null; last = null; this.arrow.toggleAttribute('hidden', true); });
    c.addEventListener('wheel', (e) => { e.preventDefault(); this.zoom = Math.max(0.45, Math.min(2.6, this.zoom * Math.exp(e.deltaY * 0.0012))); }, { passive: false });
  }

  // Is the pointer on the rocket? Returns the height on the body.
  near(px, py) {
    const v = this.vehicle;
    if (!v || v.wreck) return null;
    const p = (h) => { const w = v.point([0, h, 0]); const s = V(...w).project(this.camera); return s.z > 1 ? null : [((s.x + 1) / 2) * innerWidth, ((1 - s.y) / 2) * innerHeight]; };
    const a = p(0); const b = p(v.p.length);
    if (!a || !b) return null;
    const dx = b[0] - a[0]; const dy = b[1] - a[1];
    const t = Math.max(0, Math.min(1, ((px - a[0]) * dx + (py - a[1]) * dy) / (dx * dx + dy * dy + 1e-6)));
    const d = Math.hypot(px - a[0] - t * dx, py - a[1] - t * dy);
    return d < 34 ? { h: t * v.p.length } : null;
  }

  drawArrow() {
    const g = this.grab;
    const [line, head, text] = this.arrow.children;
    const { strength } = this.pull();
    const a = Math.atan2(g.y - g.y0, g.x - g.x0);
    line.setAttribute('x1', g.x0); line.setAttribute('y1', g.y0);
    line.setAttribute('x2', g.x - Math.cos(a) * 9); line.setAttribute('y2', g.y - Math.sin(a) * 9);
    const p = (r, t) => `${g.x + Math.cos(a + t) * r},${g.y + Math.sin(a + t) * r}`;
    head.setAttribute('d', `M${g.x},${g.y}L${p(-19, 0.42)}L${p(-19, -0.42)}Z`);
    text.setAttribute('x', g.x + (Math.cos(a) < 0 ? -16 : 16)); text.setAttribute('y', g.y + 5);
    text.setAttribute('text-anchor', Math.cos(a) < 0 ? 'end' : 'start');
    text.textContent = `${Math.round((strength * SHOVE_MAX) / 1000)} kN`;
    this.arrow.toggleAttribute('hidden', false);
  }

  pull() {
    const g = this.grab;
    const x = g.x - g.x0; const y = g.y - g.y0;
    const right = V(1, 0, 0).applyQuaternion(this.camera.quaternion);
    const up = V(0, 1, 0).applyQuaternion(this.camera.quaternion);
    const dir = right.multiplyScalar(x).addScaledVector(up, -y);
    const strength = Math.min(1, Math.hypot(x, y) / (innerHeight * 0.3));
    return { dir: dir.lengthSq() > 0 ? dir.normalize() : V(1, 0, 0), strength };
  }

  update(dt, sim, h) {
    this.time += dt;
    this.vehicle = sim.vehicle;
    const v = sim.vehicle;
    const cam = this.camera;
    const base = V(...v.point([0, 0, 0]));
    const mid = V(...v.point([0, 19, 0]));
    const ship = V(sim.env.ship.x, sim.env.deck.y, sim.env.ship.z);
    let mode = this.mode;
    if (mode === 'auto') mode = h > 520 && !v.wreck ? 'chase' : 'ship';
    const cut = this.cut || mode !== this.now;
    this.cut = false;
    this.now = mode;
    const portrait = cam.aspect < 0.9;
    const pos = V(0, 0, 0);
    const look = V(0, 0, 0);
    let fov = 42;

    if (mode === 'chase') {
      const a = 2.62 + this.turn + Math.sin(this.time * 0.05) * 0.18;
      const e = 0.06 + this.lift;
      const d = (portrait ? 128 : 92) * this.zoom;
      pos.set(Math.cos(a) * Math.cos(e), Math.sin(e), Math.sin(a) * Math.cos(e)).multiplyScalar(d).add(mid);
      if (pos.y < 3) pos.y = 3;
      look.copy(mid).add(V(0, -7, 0));
      fov = 44;
    } else if (mode === 'ship') {
      // Low over the water, looking past the ship; pulls in as the rocket comes down
      const near = 1 - smooth(20, 420, h);
      const a = 2.50 + this.turn + near * 0.10;
      const d = (portrait ? 205 : 172 - 42 * near) * this.zoom;
      const e = 0.06 + 0.10 * near + this.lift * 0.8;
      pos.set(ship.x + Math.cos(a) * Math.cos(e) * d, Math.max(4, ship.y + 4 + Math.sin(e) * d), ship.z + Math.sin(a) * Math.cos(e) * d);
      const top = v.wreck ? 26 : Math.max(36, base.y + 46 - ship.y);
      const lo = Math.atan2(ship.y - 9 - pos.y, d);
      const hi = Math.atan2(ship.y + top - pos.y, d);
      const need = (hi - lo) * 1.36; // leaves room for the controls
      fov = Math.min(82, Math.max(portrait ? 38 : 27, (need * 180) / Math.PI));
      const m = (hi + lo) / 2 - (hi - lo) * 0.11;
      // If it misses, keep the rocket in the picture rather than the ship
      const away = Math.hypot(base.x - ship.x, base.z - ship.z);
      const w = 0.4 + 0.42 * smooth(25, 90, away) * (1 - smooth(300, 900, h));
      const hx = ship.x + (base.x - ship.x) * w;
      const hz = ship.z + (base.z - ship.z) * w;
      look.set(hx, pos.y + Math.tan(m) * d, hz);
    } else {
      const p = v.point([v.p.diameter / 2 + 1.05, 35.5, 1.1]);
      pos.set(...p);
      look.set(...v.point([1.4, 0, 0.2]));
      fov = portrait ? 86 : 70;
    }

    // Follow smoothly within a shot, jump between shots
    const k = cut || mode === 'onboard' ? 1 : 1 - Math.exp(-dt * 5);
    if (mode === 'chase' || mode === 'onboard') { cam.position.copy(pos); this.look.copy(look); } else {
      cam.position.lerp(pos, k);
      this.look.lerp(look, k);
    }
    cam.fov += (fov - cam.fov) * k;
    this.shake *= Math.exp(-dt * 1.6);
    const T = v.wreck ? 0 : v.engines.reduce((s, e) => s + e.thrust, 0) / v.p.thrustSL;
    const dist = cam.position.distanceTo(base);
    const rumble = mode === 'onboard' ? 0.018 * T : Math.min(0.25, (T * 14) / Math.max(40, dist)) * 0.35;
    const s = rumble + this.shake * 1.1;
    if (s > 0.001) {
      const t = this.time * 31;
      cam.position.x += Math.sin(t * 1.3) * s * 0.5;
      cam.position.y += Math.sin(t * 1.7 + 1) * s * 0.5;
      cam.position.z += Math.cos(t * 1.1) * s * 0.5;
    }
    if (mode === 'onboard') cam.up.copy(V(...v.point([-1, 0, 0])).sub(base).normalize()); else cam.up.set(0, 1, 0);
    cam.lookAt(this.look);
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
  }
}
