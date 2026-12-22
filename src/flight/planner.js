// Sideways planning by looking ahead. Several times a second the flight computer plays through the
// rest of the flight with a simple model of itself, sees where and how fast it would touch down, and
// improves its plan of lean angles until it ends up standing still over the landing area.
//
// This matters because leaning does different things at different speeds: falling fast, the airflow
// pushes a leaning rocket one way; slower, its own thrust pushes it the other way.
import { DEG, clamp } from '../core/math.js';
import { massProperties, SOURCES } from '../core/params.js';

// Grid fins stall softly: less force per angle at large angles.
export const finSoft = (a) => 1 / (1 + 1.5 * a * a);

const KNOTS = 8;
const MAX = 72;

export const PLAN = {
  slew: 42.8 * DEG, // rad/s, turning speed to count on before lighting the engines
  torque: 0.953, // share of the turning force to count on
  maxLoad: SOURCES.bendingLimit.value, // air pressure times angle to the airflow
  calmTilt: 18, // deg, largest lean while braking
  stormTilt: 39.4,
  endTilt: 5.87, // deg, still allowed at touchdown ...
  tiltPerSecond: 9.02, // ... and this much more for every second before
  wSpeed: 1, // weights: sideways speed at touchdown, per m/s
  wPlace: 0.0494, // distance from the middle, per m
  wOut: 0.515, // distance outside the free zone, per m
  wLean: 5.32, // lean at touchdown, per rad
  wTurn: 8.78, // still turning at touchdown, per rad/s
  intoWind: 0.154, // deg of lean into the wind at touchdown, per m/s of wind
  wCalm: 1.06, // use of large angles, per rad
  wSmooth: 2.51, // changes along the plan, per rad
};

export class SidePlanner {
  // turn: how the attitude control reacts { kAngle, kRate, maxRate }
  constructor(cfg, site, turn) {
    this.cfg = cfg;
    this.turn = turn;
    this.site = site;
    this.x = new Float64Array(KNOTS); // planned lean along x / z at each knot
    this.z = new Float64Array(KNOTS);
    this.t0 = 0;
    this.T = 30;
    this.storm = false;
    this.p = { n: 0 };
    for (const k of ['dt', 'y', 'v', 'T', 'm', 'rho', 'tau', 'wx', 'wz', 'tilt', 'knot', 'part', 'eng', 'arm', 'ax', 'az', 'ex', 'ez']) this.p[k] = new Float64Array(MAX);
    this.stepOf = new Int32Array(KNOTS); // which step of the path a knot belongs to
    this.damp = 0.3;
    this.dice = 12345;
    this.end = { x: 0, z: 0, vx: 0, vz: 0, lx: 0, lz: 0 };
    this.track = [];
  }

  // Knots are closer together near the end, where things happen quickly.
  static at(k) { return 1 - (1 - k / (KNOTS - 1)) ** 1.5; }

  value(arr, u) {
    const s = (1 - (1 - clamp(u, 0, 1)) ** (1 / 1.5)) * (KNOTS - 1);
    const i = Math.min(KNOTS - 2, Math.floor(s));
    return arr[i] + (arr[i + 1] - arr[i]) * (s - i);
  }

  tiltLimit(tau, burning, untilBurn) {
    const most = this.storm ? PLAN.stormTilt : PLAN.calmTilt;
    if (burning) return clamp(PLAN.endTilt + PLAN.tiltPerSecond * tau, 0, most) * DEG;
    return Math.min(60 * DEG, most * DEG + PLAN.slew * Math.max(0, untilBurn - 0.3));
  }

  // path: the predicted rest of the flight, vertically. wind10: estimated wind 10 m up.
  load(path, wind10) {
    const p = this.p;
    const total = path.reduce((a, s) => a + s.dt, 0);
    const fall = path.reduce((a, s) => a + (s.T > 0 ? 0 : s.dt), 0);
    const grain = Math.max(total / 42, 0.12);
    let n = -1;
    let left = total;
    for (const s of path) {
      if (n >= 0 && p.dt[n] + s.dt <= grain * 1.01 && p.T[n] > 0 === s.T > 0) p.dt[n] += s.dt;
      else if (n < MAX - 1) {
        n += 1;
        p.dt[n] = s.dt; p.y[n] = s.y; p.v[n] = s.v; p.T[n] = s.T; p.m[n] = s.m;
      } else p.dt[n] += s.dt;
    }
    p.n = n + 1;
    for (let i = 0; i < p.n; i++) {
      const mid = left - p.dt[i] / 2;
      left -= p.dt[i];
      p.tau[i] = mid;
      const mp = massProperties(this.cfg, p.m[i] - this.cfg.dryMass);
      p.eng[i] = (p.T[i] * Math.sin(this.cfg.gimbalMax) * (mp.cg - this.cfg.gimbalPivot)) / mp.it; // turning by engine
      p.arm[i] = mp.it / p.m[i];
      this.cg = mp.cg;
      p.rho[i] = 1.225 * Math.exp(-Math.max(0, p.y[i]) / 9000);
      const f = Math.pow(clamp(p.y[i] - this.site.height + 15, 2, 600) / 10, 0.11);
      p.wx[i] = wind10[0] * f;
      p.wz[i] = wind10[1] * f;
      p.tilt[i] = this.tiltLimit(mid, p.T[i] > 0, fall - (total - mid));
      const s = (1 - (mid / total) ** (1 / 1.5)) * (KNOTS - 1);
      p.knot[i] = Math.min(KNOTS - 2, Math.floor(s));
      p.part[i] = s - p.knot[i];
    }
    this.total = total;
    this.goal = wind10.map((w) => clamp(-w * PLAN.intoWind, -9, 9) * DEG);
    for (let k = 0; k < KNOTS; k++) {
      const tau = total * (1 - SidePlanner.at(k));
      let i = 0;
      while (i < p.n - 1 && p.tau[i] > tau) i += 1;
      this.stepOf[k] = i;
    }
  }

  // Lean the rocket would really take: inside the tilt limit and the bending load limit.
  limit(lx, lz, ex, ez, q, tilt, out) {
    const max = Math.min(1.5, (PLAN.maxLoad / Math.max(q, 1)) * DEG);
    let ax = lx - ex;
    let az = lz - ez;
    const a = Math.sqrt(ax * ax + az * az);
    if (a > max) { ax *= max / a; az *= max / a; }
    let x = ex + ax;
    let z = ez + az;
    const n = Math.sqrt(x * x + z * z);
    if (n > tilt) { x *= tilt / n; z *= tilt / n; }
    out[0] = x;
    out[1] = z;
  }

  // Plays the flight to the end with a given plan.
  play(s, X, Z, end, record = null, note = false) {
    const { cfg: c, p } = this;
    let { x, z, vx, vz, lx, lz, rx: tx, rz: tz } = s;
    const { kAngle, kRate, maxRate } = this.turn;
    const low = this.cg - c.gimbalPivot;
    const high = c.finHeight - this.cg;
    const finTurn = (2 * c.finArea * c.finLiftSlope * c.finMax * high) / c.dryInertia;
    const want = [0, 0];
    const bodyA = c.area * c.liftSlopeBase;
    const finA = 2 * c.finArea * c.finLiftSlope;
    const kcA = c.crossflowCd * c.length * c.diameter;
    let time = 0;
    for (let i = 0; i < p.n; i++) {
      const dt = p.dt[i];
      const rx = vx - p.wx[i];
      const rz = vz - p.wz[i];
      const V = Math.sqrt(rx * rx + rz * rz + p.v[i] * p.v[i]) + 1e-6;
      const q = 0.5 * p.rho[i] * V * V;
      const ex = -rx / V; const ey = p.v[i] / V; const ez = -rz / V;
      const es = Math.sqrt(ex * ex + ez * ez) + 1e-9;
      const ea = Math.atan2(es, ey) / es;
      const kn = p.knot[i]; const pa = p.part[i];
      this.limit(X[kn] + (X[kn + 1] - X[kn]) * pa, Z[kn] + (Z[kn + 1] - Z[kn]) * pa, ex * ea, ez * ea, q, p.tilt[i], want);
      if (note) { p.ax[i] = want[0]; p.az[i] = want[1]; p.ex[i] = ex * ea; p.ez[i] = ez * ea; }
      // Turning: the same control law as the real one, with the turning force there is at this moment
      const eng = p.eng[i]; const fin = q * finTurn;
      const k = (1 - Math.exp(-kRate * dt)) / dt;
      // The airflow turns it too: it grips the tall tube above the centre of gravity.
      const n0 = Math.sqrt(lx * lx + lz * lz) + 1e-9; const s0 = Math.sin(n0) / n0; const c0 = Math.cos(n0);
      const al = ex * lx * s0 + ey * c0 + ez * lz * s0;
      const fx = ex - al * lx * s0; const fz = ez - al * lz * s0;
      const fo = Math.sqrt(Math.max(0, 1 - al * al));
      const twist = (q * (kcA * fo * (c.length / 2 - this.cg) + finA * finSoft(fo) * high - bodyA * Math.abs(al) * (this.cg - c.liftBaseHeight))) / (p.arm[i] * p.m[i]);
      let ux = (clamp(kAngle * (want[0] - lx), -maxRate, maxRate) - tx) * k - twist * fx;
      let uz = (clamp(kAngle * (want[1] - lz), -maxRate, maxRate) - tz) * k - twist * fz;
      const un = Math.sqrt(ux * ux + uz * uz); const most = PLAN.torque * (eng + fin) + 0.004;
      if (un > most) { ux *= most / un; uz *= most / un; }
      const ax = ux + twist * fx; const az = uz + twist * fz;
      const dx = (tx + 0.5 * ax * dt) * dt; const dz = (tz + 0.5 * az * dt) * dt;
      tx += ax * dt; tz += az * dt;
      // Swivelling the engine to turn also pushes the whole rocket the other way for a moment
      const part = (eng * eng) / (eng * eng + fin * fin + 1e-9);
      const kick = p.arm[i] * ((1 - part) / high - part / low);
      const mx = lx + dx / 2; const mz = lz + dz / 2;
      lx += dx; lz += dz;
      const n = Math.sqrt(mx * mx + mz * mz) + 1e-9;
      const sn = Math.sin(n) / n;
      const bx = mx * sn; const bz = mz * sn; const by = Math.cos(n);
      const along = ex * bx + ey * by + ez * bz;
      const ox = ex - along * bx; const oy = ey - along * by; const oz = ez - along * bz;
      const off = Math.sqrt(ox * ox + oy * oy + oz * oz);
      const side = q * (bodyA * Math.abs(along) + finA * finSoft(off) + kcA * off);
      const drag = q * (c.area * (p.T[i] > 0 ? 0.62 : 1.25) + 4 * c.finArea * c.finDrag);
      const fade = Math.exp(-time / 1.5); // what the model cannot explain, assumed to pass soon
      const gx = (p.T[i] * bx + side * ox + drag * ex) / p.m[i] + s.bx * fade + kick * ux;
      const gz = (p.T[i] * bz + side * oz + drag * ez) / p.m[i] + s.bz * fade + kick * uz;
      x += vx * dt + 0.5 * gx * dt * dt; z += vz * dt + 0.5 * gz * dt * dt;
      vx += gx * dt; vz += gz * dt;
      time += dt;
      if (record) record.push([x, p.y[i] - p.v[i] * dt * 0.5, z]);
    }
    end.x = x; end.z = z; end.vx = vx; end.vz = vz; end.lx = lx; end.lz = lz; end.tx = tx; end.tz = tz;
    return end;
  }

  // Residuals per axis, all at touchdown: speed, place, lean, turning.
  errors(end) {
    const zone = this.site.zone;
    const t = this.site.target;
    const place = (v, half) => PLAN.wPlace * v + PLAN.wOut * (v > half ? v - half : v < -half ? v + half : 0);
    return [
      [PLAN.wSpeed * end.vx, place(end.x - t[0], zone[0]), PLAN.wLean * (end.lx - this.goal[0]), PLAN.wTurn * end.tx],
      [PLAN.wSpeed * end.vz, place(end.z - t[1], zone[1]), PLAN.wLean * (end.lz - this.goal[1]), PLAN.wTurn * end.tz],
    ];
  }

  // One or more improvement rounds (Gauss-Newton with damping).
  improve(s, t, rounds) {
    // Carry the old plan over to the shorter remaining time
    const oldT = this.T;
    const gone = t - this.t0;
    if (gone > 0 || this.total !== oldT) {
      const nx = new Float64Array(KNOTS);
      const nz = new Float64Array(KNOTS);
      for (let k = 0; k < KNOTS; k++) {
        const u = clamp(1 - ((1 - SidePlanner.at(k)) * this.total) / oldT, clamp(gone / oldT, 0, 1), 1);
        nx[k] = this.value(this.x, u);
        nz[k] = this.value(this.z, u);
      }
      this.x = nx; this.z = nz;
      this.t0 = t;
      this.T = this.total;
    }

    const cost = (X, Z, r) => {
      let sum = 0;
      for (const axis of r) for (const v of axis) sum += v * v;
      for (const A of [X, Z]) {
        for (let k = 0; k < KNOTS; k++) {
          sum += (PLAN.wCalm * A[k]) ** 2;
          if (k) sum += (PLAN.wSmooth * (A[k] - A[k - 1])) ** 2;
        }
      }
      return sum;
    };

    // A plan beyond the limits has no effect there. Pull it back to the limit, otherwise the search
    // cannot see that it could do better.
    const settle = () => {
      const p = this.p;
      this.play(s, this.x, this.z, this.end, null, true);
      for (let k = 0; k < KNOTS; k++) {
        const i = this.stepOf[k];
        const far = Math.hypot(this.x[k] - p.ax[i], this.z[k] - p.az[i]);
        if (far > 0.03) {
          this.x[k] = p.ax[i] + ((this.x[k] - p.ax[i]) * 0.03) / far;
          this.z[k] = p.az[i] + ((this.z[k] - p.az[i]) * 0.03) / far;
        }
      }
    };

    settle();
    let r0 = this.errors(this.play(s, this.x, this.z, this.end));
    let c0 = cost(this.x, this.z, r0);
    const attempt = (X, Z) => {
      const r = this.errors(this.play(s, X, Z, this.end));
      const c1 = cost(X, Z, r);
      if (!(c1 < c0)) return false;
      this.x = X; this.z = Z; c0 = c1; r0 = r;
      return true;
    };

    const probe = {};
    for (let round = 0; round < rounds; round++) {
      const J = [[], []]; // J[axis][knot] = change of the four residuals
      for (let k = 0; k < KNOTS; k++) {
        const X = Float64Array.from(this.x);
        const Z = Float64Array.from(this.z);
        // Probe towards the airflow direction, which is always inside the limits
        const i = this.stepOf[k];
        const hx = X[k] > this.p.ex[i] ? -0.05 : 0.05;
        const hz = Z[k] > this.p.ez[i] ? -0.05 : 0.05;
        X[k] += hx; Z[k] += hz; // the axes hardly influence each other, so probe both at once
        const r = this.errors(this.play(s, X, Z, probe));
        J[0].push(r[0].map((v, m) => (v - r0[0][m]) / hx));
        J[1].push(r[1].map((v, m) => (v - r0[1][m]) / hz));
      }
      const step = [0, 1].map((a) => {
        const P = a ? this.z : this.x;
        const A = Array.from({ length: KNOTS }, () => new Float64Array(KNOTS + 1));
        for (let i = 0; i < KNOTS; i++) {
          for (let j = 0; j < KNOTS; j++) for (let m = 0; m < 4; m++) A[i][j] += J[a][i][m] * J[a][j][m];
          for (let m = 0; m < 4; m++) A[i][KNOTS] -= J[a][i][m] * r0[a][m];
          A[i][i] += PLAN.wCalm ** 2 + this.damp;
          A[i][KNOTS] -= PLAN.wCalm ** 2 * P[i];
          for (const [n, on] of [[i - 1, i > 0], [i + 1, i < KNOTS - 1]]) {
            if (!on) continue;
            A[i][i] += PLAN.wSmooth ** 2;
            A[i][n] -= PLAN.wSmooth ** 2;
            A[i][KNOTS] -= PLAN.wSmooth ** 2 * (P[i] - P[n]);
          }
        }
        return solve(A);
      });
      const moved = (f) => attempt(
        this.x.map((v, k) => clamp(v + f * clamp(step[0][k], -0.4, 0.4), -1.4, 1.4)),
        this.z.map((v, k) => clamp(v + f * clamp(step[1][k], -0.4, 0.4), -1.4, 1.4)),
      );
      if (moved(1) || moved(0.4)) this.damp = Math.max(0.05, this.damp * 0.6);
      else this.damp = Math.min(400, this.damp * 4);
      if (c0 < 0.3) break;
    }
    // A few random variations help out of dead ends (own dice, so every flight stays repeatable)
    if (c0 > 4) {
      const dice = () => { this.dice = (this.dice * 16807) % 2147483647; return this.dice / 2147483647 - 0.5; };
      for (let i = 0; i < 10; i++) {
        const size = i % 2 ? 0.8 : 0.25;
        const k0 = Math.floor((dice() + 0.5) * KNOTS);
        const nudge = (v, k) => v + dice() * size * (Math.abs(k - k0) < 2 ? 1 : 0.15);
        attempt(this.x.map(nudge), this.z.map(nudge));
      }
    }
    this.play(s, this.x, this.z, this.end);
    // How badly it would end: sideways speed plus distance outside the free zone
    const out = (v, half) => Math.max(0, Math.abs(v) - half);
    this.trouble = Math.hypot(this.end.vx, this.end.vz)
      + 0.3 * Math.hypot(out(this.end.x - this.site.target[0], this.site.zone[0]), out(this.end.z - this.site.target[1], this.site.zone[1]));
  }

  // Lean to command right now, as angles.
  command(t) {
    const u = (t + 0.05 - this.t0) / this.T;
    return [this.value(this.x, u), this.value(this.z, u)];
  }
}

// Gaussian elimination with pivoting on an augmented matrix.
function solve(A) {
  const n = A.length;
  for (let i = 0; i < n; i++) {
    let p = i;
    for (let r = i + 1; r < n; r++) if (Math.abs(A[r][i]) > Math.abs(A[p][i])) p = r;
    [A[i], A[p]] = [A[p], A[i]];
    const d = A[i][i] || 1e-9;
    for (let r = i + 1; r < n; r++) {
      const f = A[r][i] / d;
      for (let c = i; c <= n; c++) A[r][c] -= f * A[i][c];
    }
  }
  const x = new Float64Array(n);
  for (let i = n - 1; i >= 0; i--) {
    let s = A[i][n];
    for (let c = i + 1; c < n; c++) s -= A[i][c] * x[c];
    x[i] = s / (A[i][i] || 1e-9);
  }
  return x;
}
