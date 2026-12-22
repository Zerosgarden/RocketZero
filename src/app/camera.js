// Camera work: an automatic director, three fixed views and free flight. Also handles grabbing the rocket.
import * as THREE from 'three';

export const PULL_MAX = 700e3; // newtons, almost three times the weight of the rocket
const GRIP = 2.5e4; // N s/m, keeps the rocket from swinging wildly on the hand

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
    this.onGrab = null;
    this.onRelease = null;
    this.onFly = null;
    this.keys = new Set();
    this.fly = { pos: V(0, 0, 0), yaw: 0, pitch: 0, vel: V(0, 0, 0), speed: 45, follow: true, base: null };
    this.arrow = document.getElementById('pull');
    this.bind();
  }

  restart() { this.cut = true; this.time = 0; }

  bind() {
    const c = this.canvas;
    let last = null;
    c.addEventListener('pointerdown', (e) => {
      c.setPointerCapture(e.pointerId);
      const hit = this.near(e.clientX, e.clientY);
      if (hit) {
        this.grab = { h: hit.h, x: e.clientX, y: e.clientY };
        c.classList.add('holding');
        this.onGrab?.(this.grab);
      }
      last = [e.clientX, e.clientY];
    });
    c.addEventListener('pointermove', (e) => {
      this.mouse = [e.clientX, e.clientY];
      if (!last) return;
      if (this.grab) { this.grab.x = e.clientX; this.grab.y = e.clientY; return; }
      const dx = e.clientX - last[0]; const dy = e.clientY - last[1];
      last = [e.clientX, e.clientY];
      if (this.mode === 'fly') {
        this.fly.yaw -= dx * 0.0032;
        this.fly.pitch = Math.max(-1.5, Math.min(1.5, this.fly.pitch - dy * 0.0032));
        return;
      }
      this.turn -= dx * 0.005;
      this.lift = Math.max(-0.5, Math.min(1.1, this.lift + dy * 0.004));
    });
    c.addEventListener('pointerleave', () => { this.mouse = null; });
    const end = () => { last = null; this.letGo(); };
    c.addEventListener('pointerup', end);
    c.addEventListener('pointercancel', end);
    c.addEventListener('wheel', (e) => {
      e.preventDefault();
      if (this.mode === 'fly') this.fly.speed = Math.max(5, Math.min(600, this.fly.speed * Math.exp(-e.deltaY * 0.0015)));
      else this.zoom = Math.max(0.45, Math.min(2.6, this.zoom * Math.exp(e.deltaY * 0.0012)));
    }, { passive: false });

    // W A S D and Q E fly, wherever these keys sit on the keyboard
    const FLY = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE'];
    addEventListener('keydown', (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (FLY.includes(e.code)) {
        this.keys.add(e.code);
        if (this.mode !== 'fly') this.onFly?.();
      } else if (e.code.startsWith('Shift')) this.keys.add('Shift');
      else if (e.code === 'KeyF' && !e.repeat && this.mode === 'fly') { this.fly.follow = !this.fly.follow; this.onFollow?.(this.fly.follow); }
    });
    addEventListener('keyup', (e) => { this.keys.delete(e.code.startsWith('Shift') ? 'Shift' : e.code); });
    addEventListener('blur', () => { this.keys.clear(); this.letGo(); });
  }

  letGo() {
    if (!this.grab) return;
    this.grab = null;
    this.canvas.classList.remove('holding');
    this.arrow.toggleAttribute('hidden', true);
    this.onRelease?.();
  }

  // Take over from wherever the camera is right now
  startFlying() {
    const f = this.fly;
    const d = V(0, 0, -1).applyQuaternion(this.camera.quaternion);
    f.pos.copy(this.camera.position);
    f.yaw = Math.atan2(-d.x, -d.z);
    f.pitch = Math.asin(Math.max(-1, Math.min(1, d.y)));
    f.vel.set(0, 0, 0);
    f.base = null;
    f.follow = true;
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
    // Generous reach: half the length of the rocket on screen, but at least a fingertip
    const reach = Math.max(46, Math.min(90, Math.hypot(dx, dy) * 0.16));
    return d < reach ? { h: t * v.p.length } : null;
  }

  // Where the held spot is on screen, and the force of the hand in newtons (world frame).
  // Works like a rubber band between the rocket and the pointer: further is stronger.
  pullForce(vehicle) {
    const g = this.grab;
    const at = V(...vehicle.point([0, g.h, 0]));
    const cam = this.camera;
    const s = at.clone().project(cam);
    const sx = ((s.x + 1) / 2) * innerWidth; const sy = ((1 - s.y) / 2) * innerHeight;
    const dx = g.x - sx; const dy = g.y - sy;
    const right = V(1, 0, 0).applyQuaternion(cam.quaternion);
    const up = V(0, 1, 0).applyQuaternion(cam.quaternion);
    const far = Math.hypot(dx, dy);
    const strength = Math.min(1, Math.max(0, far - 10) / (innerHeight * 0.32));
    const f = right.multiplyScalar(dx).addScaledVector(up, -dy);
    if (f.lengthSq() > 0) f.normalize().multiplyScalar(strength * PULL_MAX);
    // Damping against the movement of the picture, so it follows the hand instead of oscillating
    const slip = V(...vehicle.pointVelocity([0, g.h, 0])).sub(this.drift(vehicle));
    f.addScaledVector(slip, -GRIP * Math.min(1, strength * 2.5));
    if (f.length() > PULL_MAX) f.setLength(PULL_MAX);
    this.drawArrow(sx, sy, g.x, g.y, f.length());
    return [f.x, f.y, f.z];
  }

  // How fast the picture itself moves through the world
  drift(vehicle) {
    if (this.now === 'chase' || this.now === 'onboard') return V(...vehicle.v);
    if (this.now !== 'fly') return V(0, 0, 0);
    return this.fly.follow ? V(...vehicle.v).add(this.fly.vel) : this.fly.vel.clone();
  }

  drawArrow(x0, y0, x1, y1, newtons) {
    const [line, spot, text] = this.arrow.children;
    line.setAttribute('x1', x0); line.setAttribute('y1', y0); line.setAttribute('x2', x1); line.setAttribute('y2', y1);
    line.style.strokeWidth = 2 + (newtons / PULL_MAX) * 5;
    spot.setAttribute('cx', x0); spot.setAttribute('cy', y0);
    const left = x1 < x0;
    text.setAttribute('x', x1 + (left ? -22 : 22)); text.setAttribute('y', y1 + 5);
    text.setAttribute('text-anchor', left ? 'end' : 'start');
    text.textContent = `${Math.round(newtons / 1000)} kN`;
    this.arrow.toggleAttribute('hidden', false);
  }

  flyUpdate(dt, sim, base) {
    const f = this.fly; const k = this.keys; const v = sim.vehicle;
    const on = (c) => (k.has(c) ? 1 : 0);
    const cy = Math.cos(f.yaw); const sy = Math.sin(f.yaw); const cp = Math.cos(f.pitch);
    const ahead = V(-sy * cp, Math.sin(f.pitch), -cy * cp);
    const right = V(cy, 0, -sy);
    const want = ahead.multiplyScalar(on('KeyW') - on('KeyS')).addScaledVector(right, on('KeyD') - on('KeyA')).add(V(0, on('KeyE') - on('KeyQ'), 0));
    if (want.lengthSq() > 0) want.normalize().multiplyScalar(f.speed * (k.has('Shift') ? 5 : 1));
    f.vel.lerp(want, 1 - Math.exp(-dt * 7));
    // Travel along with the falling rocket, unless told to let go
    if (f.follow && f.base && !v.wreck) f.pos.add(base.clone().sub(f.base));
    f.base = base.clone();
    f.pos.addScaledVector(f.vel, dt);
    const floor = sim.env.surface(f.pos.x, f.pos.z) + 1.7;
    if (f.pos.y < floor) f.pos.y = floor;
    f.pos.x = Math.max(-9000, Math.min(9000, f.pos.x)); f.pos.z = Math.max(-9000, Math.min(9000, f.pos.z)); f.pos.y = Math.min(6000, f.pos.y);
    return f.pos.clone().add(V(-sy * cp, Math.sin(f.pitch), -cy * cp).multiplyScalar(50));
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
    } else if (mode === 'fly') {
      look.copy(this.flyUpdate(dt, sim, base));
      pos.copy(this.fly.pos);
      fov = portrait ? 66 : 55;
    } else {
      const p = v.point([v.p.diameter / 2 + 1.05, 35.5, 1.1]);
      pos.set(...p);
      look.set(...v.point([1.4, 0, 0.2]));
      fov = portrait ? 86 : 70;
    }

    // Follow smoothly within a shot, jump between shots
    const k = cut || mode === 'onboard' ? 1 : 1 - Math.exp(-dt * 5);
    if (mode === 'chase' || mode === 'onboard' || mode === 'fly') { cam.position.copy(pos); this.look.copy(look); } else {
      cam.position.lerp(pos, k);
      this.look.lerp(look, k);
    }
    cam.fov += (fov - cam.fov) * k;
    this.shake *= Math.exp(-dt * 1.6);
    const T = v.wreck ? 0 : v.engines.reduce((s, e) => s + e.thrust, 0) / v.p.thrustSL;
    const dist = cam.position.distanceTo(base);
    const rumble = mode === 'onboard' ? 0.018 * T : Math.min(0.25, (T * 14) / Math.max(40, dist)) * 0.35;
    const s = (rumble + this.shake * 1.1) * (mode === 'fly' ? 0.35 : 1);
    if (s > 0.001) {
      const t = this.time * 31;
      cam.position.x += Math.sin(t * 1.3) * s * 0.5;
      cam.position.y += Math.sin(t * 1.7 + 1) * s * 0.5;
      cam.position.z += Math.cos(t * 1.1) * s * 0.5;
    }
    if (mode === 'onboard') cam.up.copy(V(...v.point([-1, 0, 0])).sub(base).normalize()); else cam.up.set(0, 1, 0);
    cam.lookAt(this.look);
    // Nothing is close when flying high: moving the near limit out keeps far surfaces sorted
    cam.near = Math.max(0.8, Math.min(30, 0.2 * Math.min(cam.position.y - 130, cam.position.distanceTo(mid) - 40)));
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
    if (!this.grab) this.canvas.classList.toggle('reach', Boolean(this.mouse && this.near(...this.mouse)));
  }
}
