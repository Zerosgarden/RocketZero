// Where am I? Inertial navigation corrected by GPS and radar.
// Tracks the point where the IMU is mounted, then converts to the centre of gravity.
import { add, sub, cross, qMul, qNormalize, qFromRotVec, qRotate } from '../core/math.js';
import { gravity } from '../core/params.js';

// Kalman filter for one axis: position, velocity, acceleration bias.
class AxisFilter {
  constructor(p, v) {
    this.x = [p, v, 0];
    this.P = [[4, 0, 0], [0, 0.25, 0], [0, 0, 0.09]];
  }

  predict(a, dt) {
    const x = this.x;
    const acc = a + x[2];
    x[0] += x[1] * dt + 0.5 * acc * dt * dt;
    x[1] += acc * dt;
    const P = this.P;
    // P = F P F' + Q with F = [[1,dt,0],[0,1,dt],[0,0,1]]
    const p00 = P[0][0] + 2 * dt * P[0][1] + dt * dt * P[1][1];
    const p01 = P[0][1] + dt * (P[0][2] + P[1][1]) + dt * dt * P[1][2];
    const p02 = P[0][2] + dt * P[1][2];
    const p11 = P[1][1] + 2 * dt * P[1][2] + dt * dt * P[2][2];
    const p12 = P[1][2] + dt * P[2][2];
    P[0][0] = p00 + 1e-6;
    P[0][1] = P[1][0] = p01;
    P[0][2] = P[2][0] = p02;
    P[1][1] = p11 + 0.004 * dt;
    P[1][2] = P[2][1] = p12;
    P[2][2] += 0.0008 * dt;
  }

  // Measurement of position (k = 0) or velocity (k = 1); `residual` is measured - expected.
  update(k, residual, variance) {
    const P = this.P;
    const s = P[k][k] + variance;
    const g = [P[0][k] / s, P[1][k] / s, P[2][k] / s];
    for (let i = 0; i < 3; i++) this.x[i] += g[i] * residual;
    const row = [...P[k]];
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) P[i][j] -= g[i] * row[j];
  }
}

export class Navigator {
  constructor(cfg, init, site) {
    this.cfg = cfg;
    this.site = site;
    this.q = [...init.q];
    this.w = [0, 0, 0];
    this.axes = [0, 1, 2].map((k) => new AxisFilter(init.r[k], init.v[k]));
    this.history = [];
    this.lastGps = 0;
    this.lastRadar = 0;
    this.specific = [0, 0, 0]; // measured force per mass, body frame, smoothed
    this.wDot = [0, 0, 0];
    // Height of the deck above the sea, and how fast it moves
    this.deck = { y: site.height, v: 0, seen: -1 };
  }

  update(s) {
    const { dt } = s;
    this.w = s.dth.map((x) => x / dt);
    const qMid = qNormalize(qMul(this.q, qFromRotVec(s.dth.map((x) => x / 2))));
    this.q = qNormalize(qMul(this.q, qFromRotVec(s.dth)));

    const f = s.dv.map((x) => x / dt);
    const aw = qRotate(qMid, f);
    const g = gravity(this.axes[1].x[0]);
    this.axes[0].predict(aw[0], dt);
    this.axes[1].predict(aw[1] - g, dt);
    this.axes[2].predict(aw[2], dt);
    this.deck.y += this.deck.v * dt;

    this.history.push({ t: s.t, r: this.axes.map((a) => a.x[0]), v: this.axes.map((a) => a.x[1]) });
    if (this.history.length > 60) this.history.shift();

    if (s.gps) {
      // GPS describes the past, so compare it with where we thought we were back then.
      const when = s.t - s.gps.age;
      const past = this.history.reduce((a, b) => (Math.abs(b.t - when) < Math.abs(a.t - when) ? b : a));
      for (let k = 0; k < 3; k++) {
        const dr = s.gps.r[k] - past.r[k];
        const dv = s.gps.v[k] - past.v[k];
        this.axes[k].update(0, dr, 0.5);
        this.axes[k].update(1, dv, 0.01);
      }
      this.lastGps = s.t;
    }
    if (s.radar !== null) {
      this.lastRadar = s.t;
      this.radar(s.radar, s.t);
    }
  }

  // Radar gives the height above whatever is below. Decide: is that the deck or the sea?
  radar(range, t) {
    const down = qRotate(this.q, [0, -1, 0]);
    const imuToBase = qRotate(this.q, [0, -this.cfg.imuHeight, 0]);
    const baseY = this.axes[1].x[0] + imuToBase[1];
    const surface = baseY + down[1] * range;
    // Next to the ship is the sea, 6.5 m lower. Anything too far from the known height is not the deck.
    if (range < 300 && Math.abs(surface - this.site.height) < 2.6) {
      if (this.deck.seen < 0) {
        this.deck.y = surface;
        this.deck.v = 0;
      } else {
        const e = surface - this.deck.y;
        const k = range < 120 ? 0.3 : 0.12;
        this.deck.y += k * e;
        this.deck.v += (range < 120 ? 0.35 : 0.05) * e;
        this.deck.v = Math.max(-2, Math.min(2, this.deck.v));
      }
      this.deck.seen = t;
    }
  }

  // State of the centre of gravity, which sits `cg` metres above the engine end.
  state(cg) {
    const arm = [0, cg - this.cfg.imuHeight, 0];
    const r = add(this.axes.map((a) => a.x[0]), qRotate(this.q, arm));
    const v = add(this.axes.map((a) => a.x[1]), qRotate(this.q, cross(this.w, arm)));
    return { r, v, q: this.q, w: this.w };
  }

  // Force per mass (everything except gravity) at the centre of gravity, body frame.
  specificForce(s, cg, wDot) {
    const f = s.dv.map((x) => x / s.dt);
    const arm = [0, this.cfg.imuHeight - cg, 0];
    const lever = add(cross(wDot, arm), cross(this.w, cross(this.w, arm)));
    return sub(f, lever);
  }
}
