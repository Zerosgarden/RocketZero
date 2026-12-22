// The flight software. It gets sensor packets and returns actuator commands, nothing else.
// It must never import the vehicle, the environment or the simulation (a test checks this).
import {
  DEG, clamp, add, sub, scale, cross, dot, norm, unit, qRotate, qRotateInv, solve3,
} from '../core/math.js';
import { massProperties, atmosphere, gravity, dragCoefficient } from '../core/params.js';
import { Navigator } from './navigator.js';
import { SidePlanner, finSoft } from './planner.js';

const FIN_AZIMUTH = [0, 90, 180, 270].map((d) => d * DEG);

export const TUNE = {
  controlRate: 50, // Hz
  touchdownSpeed: 1.0, // m/s, downwards
  // Plan the burn at this share of the thrust range. The rest is reserve in both directions.
  planShare: [0.62, 0.4, 0.65], // with one, two, three engines
  endShare: 0.156, // gentle at the end: the slower, the softer
  stormSink: 2.96, // m/s
  galeSink: 3.65,
  galeUnder: 0.113, // m
  galeEnd: 0.189,
  stormEnd: 0.5,
  kAngle: 1.05,
  kRate: 2.65,
  maxRate: 20 * DEG,
  trouble: 1.82, // expected misery at touchdown (m/s) that calls for more engines
  handover: 11.4, // m/s, from three engines to one
  spare: 1.88, // m of height to keep in hand for the handover
  lead: 2.57, // overshoot in throttle commands, because the engines answer slowly
  finishPair: 0.574, // the same with two engines
  gale: 25, // m/s of wind above which one engine cannot hold the rocket upright any more
  finishShare: 0.647, // of full thrust, when the last engine takes over
};

// An actuator is written off if its (noisy) position hardly changes for 0.3 s although it was
// told to be somewhere else the whole time.
class JamDetector {
  constructor() { this.log = []; }

  jammed(want, is, error, wobble) {
    this.log.push([want - is, is]);
    if (this.log.length > 15) this.log.shift();
    if (this.log.length < 15) return false;
    const pos = this.log.map((x) => x[1]);
    const off = this.log.map((x) => x[0]);
    return Math.max(...pos) - Math.min(...pos) < wobble && (Math.min(...off) > error || Math.max(...off) < -error);
  }
}

const lag = (dt, tau) => 1 - Math.exp(-dt / tau);

export class Autopilot {
  // cfg: the rocket as designed. init: state handed over from earlier in the flight.
  // site: { target: [x, z] of the landing spot, height, zone: free room around it }.
  constructor(cfg, init, site) {
    this.cfg = cfg;
    this.site = site;
    this.nav = new Navigator(cfg, init, site);
    this.target = site.target;
    this.phase = 'coast'; // coast | burn | down
    this.set = [0]; // engines in use: the centre one, unless there is a reason for more
    this.fall = 60; // s until the engines light
    this.closing = null; // engine to shut down once the new ones are running
    this.sink = TUNE.touchdownSpeed;
    this.endShare = TUNE.endShare;
    this.storm = false; // brake hard with three engines first ...
    this.last = [0]; // ... then land on these
    this.burnStart = -1;
    this.count = 0;
    this.prop = cfg.propellant;
    this.wPrev = null;
    this.wDot = [0, 0, 0];
    this.wind10 = [0, 0]; // wind 10 m up, estimated from how the airflow pushes the rocket around
    this.wind = [0, 0, 0]; // the same at the rocket's height
    this.dForce = [0, 0, 0]; // acceleration that is still unexplained, world frame
    this.dMoment = [0, 0, 0]; // unexplained torque, body frame
    this.health = [1, 1, 1]; // measured / expected chamber pressure
    this.expected = [0, 0, 0];
    this.dead = [false, false, false];
    this.startedAt = [-1, -1, -1];
    this.stuck = { fins: [false, false, false, false], gimbal: [false, false, false] };
    this.watch = {
      fins: [0, 1, 2, 3].map(() => new JamDetector()),
      gimbal: [0, 1, 2].map(() => [new JamDetector(), new JamDetector()]),
    };
    this.planner = new SidePlanner(cfg, site, TUNE);
    this.weakFor = 0;
    this.rescue = false;
    this.worry = 0; // s during which the plan has not worked out with one engine
    this.standing = 0;
    this.tgo = 30;
    this.legs = false;
    this.events = [];
    this.said = new Set();
    this.cmd = {
      engines: [0, 1, 2].map(() => ({ on: false, throttle: 0, gx: 0, gz: 0 })),
      fins: [0, 0, 0, 0],
      rcs: [0, 0, 0],
      legs: false,
      anchor: false, // arms the ground anchors in the feet
    };
    this.view = {};
  }

  say(t, id, text) {
    if (this.said.has(id)) return;
    this.said.add(id);
    this.events.push({ t, id, text });
  }

  step(s) {
    this.nav.update(s);
    this.count += 1;
    const every = Math.round(1 / (s.dt * TUNE.controlRate));

    // Angular acceleration from the gyros, smoothed
    if (this.wPrev) {
      const raw = this.nav.w.map((x, i) => (x - this.wPrev[i]) / s.dt);
      const k = lag(s.dt, 0.06);
      for (let i = 0; i < 3; i++) this.wDot[i] += k * (raw[i] - this.wDot[i]);
    }
    this.wPrev = [...this.nav.w];
    this.estimateForces(s);
    if (this.count % every === 0) this.control(s, every * s.dt);
    return this.cmd;
  }

  thrustOf(chamber, pressure) {
    const c = this.cfg;
    return Math.max(0, chamber * c.thrustVac - pressure * c.nozzleArea * Math.min(1, chamber / 0.25));
  }

  // Aerodynamic model as designed, using the estimated wind.
  aero(vGround, b, h, thrust) {
    const c = this.cfg;
    const v = sub(vGround, this.wind);
    const air = atmosphere(h);
    const speed = norm(v);
    const q = 0.5 * air.rho * speed * speed;
    const e = speed > 1 ? scale(v, -1 / speed) : [0, 1, 0];
    const ct = q > 1 ? thrust / (q * c.area) : 10;
    const shield = 1 - c.plumeShield * Math.min(1, ct / 2);
    const cd = dragCoefficient(c, speed / air.a) * shield * (this.legs ? 1.35 : 1);
    const drag = q * (c.area * cd + 4 * c.finArea * c.finDrag);
    const off = sub(e, scale(b, dot(e, b)));
    const alpha = norm(off);
    // Side force grows with the angle to the airflow (kl) and with its square (kc).
    const kl = q * (c.area * c.liftSlopeBase * Math.abs(dot(e, b)) + 2 * c.finArea * c.finLiftSlope * finSoft(alpha));
    const kc = q * c.crossflowCd * c.length * c.diameter;
    return { speed, q, e, drag, kl, kc, slope: kl + kc * alpha, off, air };
  }

  estimateForces(s) {
    const c = this.cfg;
    this.prop += lag(s.dt, 1) * (s.propellant - this.prop);
    this.mp = massProperties(c, this.prop);
    const st = this.nav.state(this.mp.cg);
    this.st = st;
    const air = atmosphere(st.r[1]);
    this.thrust = s.chamber.map((p) => this.thrustOf(p, air.p));
    const total = this.thrust.reduce((a, x) => a + x, 0);
    const b = qRotate(st.q, [0, 1, 0]);
    const a = this.aero(st.v, b, st.r[1], total);

    // Measured force minus explained force = wind, model error, damaged hardware.
    const f = qRotate(st.q, this.nav.specificForce(s, this.mp.cg, this.wDot));
    const model = add(this.controlForce(s, a), add(scale(a.off, a.slope), scale(a.e, a.drag)));
    const k = lag(s.dt, 0.35);
    const res = f.map((x, i) => x - model[i] / this.mp.m);
    for (let i = 0; i < 3; i++) this.dForce[i] += k * (res[i] - this.dForce[i]);
    // Sideways leftovers are most likely wind: how much more wind would explain them?
    const perWind = (a.kl + 2 * a.kc * norm(a.off) + a.drag) / Math.max(a.speed, 5) / this.mp.m;
    if (a.q > 150) {
      // While braking and turning hard, the leftovers are mostly not wind. Trust what was learned while falling.
      const kw = lag(s.dt, this.phase === 'coast' ? 0.9 : 12);
      const f10 = Math.pow(clamp(st.r[1] - this.site.height, 2, 600) / 10, 0.11); // wind grows with height
      for (const i of [0, 1]) {
        const step = clamp(this.dForce[i * 2] / Math.max(perWind, 0.02), -40, 40);
        this.wind10[i] = clamp(this.wind10[i] + (kw * step) / f10, -100, 100);
        this.wind[i * 2] = this.wind10[i] * f10;
      }
    }

    // The same for torque
    const B = this.effectors(s, a);
    const M = this.offsetTorque();
    for (const e of B) for (let i = 0; i < 3; i++) M[i] += e.m[i] * e.now;
    const I = [this.mp.it, this.mp.ir, this.mp.it];
    const km = lag(s.dt, 0.2);
    for (let i = 0; i < 3; i++) this.dMoment[i] += km * (I[i] * this.wDot[i] - M[i] - this.dMoment[i]);
    this.aeroNow = a;
    this.bNow = b;
  }

  // Thrust and fin forces, from where the engines and fins really are. World frame.
  controlForce(s, a) {
    const c = this.cfg;
    const F = [0, 0, 0];
    this.thrust.forEach((T, i) => {
      F[0] += T * Math.sin(s.gimbal[i][0]);
      F[1] += T;
      F[2] += T * Math.sin(s.gimbal[i][1]);
    });
    const k = a.q * c.finArea * c.finLiftSlope;
    FIN_AZIMUTH.forEach((az, i) => {
      F[0] -= Math.sin(az) * k * s.fins[i];
      F[2] += Math.cos(az) * k * s.fins[i];
    });
    return qRotate(this.st.q, F);
  }

  // Torque from engines that push off centre, for example with only one of the outer pair left.
  offsetTorque() {
    return [0, 0, this.thrust.reduce((a, T, i) => a + T * this.cfg.engineX[i], 0)];
  }

  // Every healthy surface that can turn the rocket, with its torque per radian.
  effectors(s, a) {
    const c = this.cfg;
    const list = [];
    const k = a.q * c.finArea * c.finLiftSlope;
    FIN_AZIMUTH.forEach((az, i) => {
      if (this.stuck.fins[i]) return;
      const ry = c.finHeight - this.mp.cg;
      const ex = Math.cos(az);
      const ez = Math.sin(az);
      list.push({
        kind: 'fin', i, now: s.fins[i], max: c.finMax,
        m: cross([c.finRadius * ex, ry, c.finRadius * ez], [-ez * k, 0, ex * k]),
      });
    });
    c.engineX.forEach((x, i) => {
      if (this.stuck.gimbal[i] || this.thrust[i] < 1e4) return;
      const arm = [x, c.gimbalPivot - this.mp.cg, 0];
      list.push({ kind: 'gx', i, now: s.gimbal[i][0], max: c.gimbalMax, m: cross(arm, [this.thrust[i], 0, 0]) });
      list.push({ kind: 'gz', i, now: s.gimbal[i][1], max: c.gimbalMax, m: cross(arm, [0, 0, this.thrust[i]]) });
    });
    return list;
  }

  // "If I lit the engines right now, where would I come to a stop?"
  predictStop(share, set, burning = false) {
    const c = this.cfg;
    const { st, mp } = this;
    let y = st.r[1] - mp.cg - c.legDrop;
    let v = st.v[1];
    let { m } = mp;
    const n = set.length;
    const goal = this.nav.deck.y;
    const cos = clamp(this.bNow[1], 0.8, 1);
    const ref = atmosphere(Math.max(0, y));
    const cd0 = dragCoefficient(c, Math.abs(v) / ref.a);
    const dt = 0.1;
    let t = 0;
    const y0 = y;
    const path = [];
    const bias = this.phase === 'coast' ? clamp(this.dForce[1], -3, 3) : 0;
    while (v < -this.sink && t < 40) {
      const rho = 1.225 * Math.exp(-Math.max(0, y) / 9000);
      const pa = 101325 * Math.exp(-Math.max(0, y) / 8400);
      const up = burning ? 1 : t < c.ignitionDelay ? 0 : 1 - Math.exp(-(t - c.ignitionDelay) / c.thrustLag);
      if (this.storm && v > -TUNE.handover) {
        const last = this.finish(-v, m, pa);
        for (let i = 0; i < 8; i++) {
          const x = (i + 0.5) / 8;
          path.push({ dt: last.time / 8, y: y - last.height * (1 - (1 - x) ** 2), v: -v * (1 - x), T: m * (last.brake + 9.8), m });
        }
        y -= last.height;
        t += last.time;
        break;
      }
      const chamber = (c.chamberMin + share * (1 - c.chamberMin)) * up;
      const T = n * this.thrustOf(chamber, pa);
      const q = 0.5 * rho * v * v;
      const ct = q > 1 ? T / (q * c.area) : 10;
      const shield = 1 - c.plumeShield * Math.min(1, ct / 2);
      const D = q * (c.area * cd0 * shield + 4 * c.finArea * c.finDrag);
      const a = (T * cos + D) / m - gravity(y) + bias * (v / st.v[1]) ** 2;
      path.push({ dt, y, v: -v, T, m });
      v += a * dt;
      y += v * dt;
      m -= n * c.mdotMax * chamber * dt;
      t += dt;
    }
    return { height: y - goal, time: t, distance: y0 - y, path };
  }

  // Last part on one or two engines, from speed v: strong at first, gentle at the end.
  finish(v, m, pressure) {
    const c = this.cfg;
    const n = this.last.length;
    const first = n === 1 ? TUNE.finishShare : TUNE.finishPair;
    const a0 = (n * first * this.thrustOf(1, pressure) * this.health[this.last[0]]) / m - 9.8;
    const a1 = (n * this.thrustOf(c.chamberMin + this.endShare * (1 - c.chamberMin), pressure)) / m - 9.8;
    const time = Math.max(0, 2 * (v - this.sink)) / Math.max(4, a0 + a1);
    return { time, height: v * time - ((2 * a0 + a1) * time * time) / 6, brake: Math.max(4, a0 + a1) / 2 };
  }

  start(t, set) {
    for (const i of set) {
      if (this.startedAt[i] < 0) this.startedAt[i] = t;
      this.cmd.engines[i].on = true;
    }
  }

  stop(set) {
    for (const i of set) {
      this.cmd.engines[i].on = false;
      this.cmd.engines[i].throttle = 0;
    }
  }

  monitor(s, dt) {
    const c = this.cfg;
    const t = s.t;
    for (let i = 0; i < 3; i++) {
      const e = this.cmd.engines[i];
      const age = t - this.startedAt[i];
      const settled = e.on && age > c.ignitionDelay;
      const want = settled ? clamp(e.throttle, c.chamberMin, 1) : 0;
      this.expected[i] += (want - this.expected[i]) * lag(dt, c.thrustLag);
      if (e.on && age > c.ignitionDelay + 0.4) {
        if (s.chamber[i] < 0.12) {
          if (!this.dead[i]) {
            this.dead[i] = true;
            this.stop([i]);
            this.say(t, `dead${i}`, 'Engine lost.');
          }
        } else if (this.expected[i] > 0.3) {
          this.health[i] += (clamp(s.chamber[i] / this.expected[i], 0.2, 1.1) - this.health[i]) * lag(dt, 0.25);
          if (this.health[i] < 0.9) this.say(t, `weak${i}`, 'Engine is losing thrust.');
        }
      }
      // An actuator that does not go where it is told is written off.
      const jammed = e.on && [e.gx, e.gz].some((want, k) => this.watch.gimbal[i][k].jammed(want, s.gimbal[i][k], 1.2 * DEG, 0.45 * DEG));
      if (jammed || this.stuck.gimbal[i]) {
        this.stuck.gimbal[i] = true;
        this.say(t, `gimbal${i}`, 'Engine will not swivel any more.');
      }
    }
    for (let i = 0; i < 4; i++) {
      if (this.watch.fins[i].jammed(this.cmd.fins[i], s.fins[i], 1.8 * DEG, 0.9 * DEG)) this.stuck.fins[i] = true;
      if (this.stuck.fins[i]) {
        this.say(t, `fin${i}`, 'A grid fin is jammed. Steering with the rest.');
      }
    }
    if (t - this.nav.lastRadar > 1.5 && this.st.r[1] - this.site.height < 220 && this.bNow[1] > 0.9) this.say(t, 'radar', 'No radar. Guessing the height from GPS.');
    if (t - this.nav.lastGps > 0.6 && t > 1) this.say(t, 'gps', 'No GPS. Flying on gyros and radar.');
  }

  control(s, dt) {
    const c = this.cfg;
    const t = s.t;
    this.monitor(s, dt);
    const { st, mp } = this;
    const deck = this.nav.deck;
    const feet = st.r[1] + qRotate(st.q, [0, -mp.cg - c.legDrop, 0])[1];
    // Height of the lowest foot, which is what touches first when leaning.
    const h = feet - deck.y - c.footRadius * Math.hypot(this.bNow[0], this.bNow[2]);
    const vUp = st.v[1] - deck.v;
    const pa = this.aeroNow.air.p;
    const g = gravity(st.r[1]);
    const contacts = s.feet.filter(Boolean).length;

    if (this.phase === 'down') {
      this.stop([0, 1, 2]);
      this.standing = contacts >= 2 ? this.standing + dt : 0;
      if (this.standing > 1) {
        this.cmd.fins = [0, 0, 0, 0];
        this.cmd.rcs = [0, 0, 0];
      } else this.steer(s, dt, [0, 1, 0]);
      this.publish(s, h, vUp, 0, [0, 0, 0]);
      return;
    }

    this.pickEngines(t);
    const n = Math.max(1, this.set.length);
    const share0 = TUNE.planShare[n - 1];
    const span = (share) => n * this.thrustOf(c.chamberMin + share * (1 - c.chamberMin), pa);
    const eff = this.set.reduce((a, i) => a + this.health[i], 0) / n;
    const live = this.set.some((i) => !this.dead[i]);
    const tMax = live ? span(1) * eff : 0;
    const tMin = live ? span(0) * eff : 0;

    let ahead = null; // how the rest of the flight will go, for planning sideways
    if (this.phase === 'coast') {
      const p = this.predictStop(share0, this.set);
      const fall = Math.max(0, h - p.distance) / Math.max(20, -st.v[1]);
      this.fall = fall;
      this.tgo = clamp(fall, 0, 60) + p.time;
      if (this.count % 24 === 0) ahead = this.fallPath(fall, h).concat(p.path);
      this.say(t, 'coast', 'Falling. Steering with the grid fins.');
      if (p.height < 2 && live) {
        this.phase = 'burn';
        this.burnStart = t;
        this.start(t, this.set);
        this.say(t, `burn${n}`, ['Landing burn. One engine.', 'Landing burn. Two engines.', 'Landing burn. Three engines.'][n - 1]);
      }
    }

    // ---- Vertical: reach touchdown speed exactly at the deck ----
    const goal = -this.sink;
    let aUp = 0;
    let need = 0;
    if (this.phase === 'burn') {
      // Thrust answers late, so plan from where the rocket will be when it does.
      const delay = c.thrustLag / TUNE.lead + 0.03;
      const aNow = (this.thrust.reduce((x, y) => x + y, 0) * this.bNow[1] + this.aeroNow.drag) / mp.m - g + this.dForce[1];
      const running = this.thrust.some((x) => x > 1e5);
      const vP = running ? Math.min(-0.2, vUp + aNow * delay) : vUp;
      // In a gale aim a little below the ground: stopping just above it would mean dropping in the wind
      const under = this.last.length === 2 ? TUNE.galeUnder : 0;
      const hh = under + Math.max(0.05, running ? h + 0.5 * (vUp + vP) * delay : h);
      const aEnd = Math.max(2, span(this.endShare) / mp.m - g);
      const k = (Math.max(0, -vP) + 2 * this.sink) / 3;
      const T = (-k + Math.sqrt(k * k + (2 * aEnd * hh) / 3)) / (aEnd / 3);
      this.tgo = clamp(T, 0.02, 60);
      aUp = (2 * (goal - vP)) / Math.max(this.tgo, 0.12) - aEnd;
      if (this.storm) {
        // First stage of two: reach the speed and height from which one engine can finish.
        const vEnd = TUNE.handover;
        const last = this.finish(vEnd, mp.m, pa);
        aUp = Math.max(0, vP * vP - vEnd * vEnd) / (2 * Math.max(1, hh - last.height - 0.1 * vEnd));
        this.tgo = Math.max(0, -vP - vEnd) / Math.max(5, aUp) + last.time;
        // The outer engines fade within a tenth of a second, so look only that far ahead
        const vH = vUp + aNow * 0.1;
        const hH = h + 0.5 * (vUp + vH) * 0.1;
        const now = this.finish(-vH, mp.m, pa);
        if (!this.last.some((i) => this.dead[i]) && (now.height + TUNE.spare < hH || -vH < 0.5 * vEnd || (this.last.length === 2 && -vP < 1.1 * vEnd))) {
          this.storm = false;
          this.stop(this.set.filter((i) => !this.last.includes(i)));
          this.set = [...this.last];
          this.say(t, 'one', this.last.length === 1 ? 'Slow enough. Down to one engine.' : 'Slow enough. Down to two engines.');
        }
      }
      const steady = Math.max(0, vP * vP - goal * goal) / (2 * hh);
      need = mp.m * (steady + g - this.dForce[1] - this.aeroNow.drag * 0.6 / mp.m);

      if (this.count % 8 === 0) ahead = this.storm ? this.predictStop(share0, this.set, true).path : this.brakePath(h, vUp, aUp, aEnd);

      // Not enough thrust any more. Keep going at full power, and light more engines at the
      // moment from which they can stop exactly at the ground.
      if (t - this.burnStart > 1.6) {
        this.weakFor = need > 0.96 * tMax ? this.weakFor + dt : 0;
        if (this.weakFor > 0.12) this.rescue = true;
        const more = this.rescue ? this.backup() : null;
        if (more && this.predictStop(TUNE.planShare[more.length - 1], more).height < 2) {
          this.closing = this.set.find((i) => !more.includes(i)) ?? null;
          this.start(t, more);
          this.set = more;
          this.rescue = false;
          this.say(t, 'rescue', 'Not enough thrust. Lighting more engines.');
        }
      }
      if (this.closing !== null && this.set.every((i) => this.thrust[i] > 0.25 * c.thrustSL)) {
        this.stop([this.closing]);
        this.closing = null;
      }
    }

    // ---- Sideways ----
    if (ahead) {
      this.planner.storm = this.storm;
      this.planner.load(ahead, this.wind10);
      const lean = Math.acos(clamp(this.bNow[1], -1, 1));
      const k = lean / Math.max(1e-6, Math.hypot(this.bNow[0], this.bNow[2]));
      const turning = cross(qRotate(st.q, st.w), this.bNow);
      this.planner.improve({
        x: st.r[0], z: st.r[2], vx: st.v[0], vz: st.v[2], lx: this.bNow[0] * k, lz: this.bNow[2] * k, rx: turning[0], rz: turning[2],
        bx: this.dForce[0], bz: this.dForce[2],
      }, t, this.phase === 'burn' ? 2 : 1);
    }
    const a = this.aeroNow;
    const es = Math.hypot(a.e[0], a.e[2]) + 1e-9;
    const ea = Math.atan2(es, a.e[1]) / es;
    const lean = [0, 0];
    this.planner.limit(...this.planner.command(t), a.e[0] * ea, a.e[2] * ea, a.q, this.planner.tiltLimit(this.tgo, this.phase === 'burn', this.fall), lean);
    const ln = Math.hypot(lean[0], lean[1]);
    const sn = ln > 1e-9 ? Math.sin(ln) / ln : 1;
    lean[0] *= sn;
    lean[1] *= sn;
    const dir = [lean[0], Math.sqrt(Math.max(0.1, 1 - lean[0] ** 2 - lean[1] ** 2)), lean[1]];

    // ---- Throttle ----
    if (this.phase === 'burn') {
      const along = Math.max(0.85, this.bNow[1]);
      const drag = (this.aeroNow.drag * this.aeroNow.e[1]) / mp.m;
      const force = (mp.m * (aUp + g - this.dForce[1] - drag)) / along;
      const others = this.closing !== null ? this.thrust[this.closing] : 0;
      const each = clamp((force - others) / n / Math.max(0.3, eff), 0, c.thrustSL * 1.1);
      const chamber = clamp((each + pa * c.nozzleArea) / c.thrustVac, c.chamberMin, 1);
      for (const i of this.set) this.cmd.engines[i].throttle = chamber;
      if (this.storm && this.last.length === 1 && !this.dead[0]) {
        // The centre engine already runs at the power it needs for the finish; the outer two do the rest.
        const mid = Math.max(chamber, TUNE.finishShare);
        const rest = (force - this.thrustOf(mid, pa) * this.health[0]) / 2;
        const outer = clamp((rest + pa * c.nozzleArea) / c.thrustVac, c.chamberMin, 1);
        this.cmd.engines[0].throttle = mid;
        this.cmd.engines[1].throttle = outer;
        this.cmd.engines[2].throttle = outer;
      }
      if (this.rescue) for (const i of this.set) this.cmd.engines[i].throttle = 1;
      if (this.closing !== null) this.cmd.engines[this.closing].throttle = 1;

      for (const i of this.set) {
        const e = this.cmd.engines[i];
        if (s.chamber[i] < 0.3) continue;
        const now = s.chamber[i] / Math.max(0.3, this.health[i]);
        e.throttle = clamp(now + (e.throttle - now) * TUNE.lead, c.chamberMin, 1);
      }

      const slow = vUp > -Math.min(0.4, this.sink * 0.3);
      if (contacts >= 2 || (contacts >= 1 && vUp > -1.6) || (slow && h < 1) || vUp > 0.4) {
        this.phase = 'down';
        this.stop([0, 1, 2]);
        this.say(t, 'cut', contacts ? 'Contact. Engine off.' : 'Engine off.');
      }
    }

    if (!this.legs && this.tgo < 7) {
      this.legs = true;
      this.say(t, 'legs', 'Legs out.');
    }
    this.cmd.legs = this.legs;
    this.cmd.anchor = this.phase === 'down';

    this.steer(s, dt, unit(dir));
    this.publish(s, h, vUp, need / Math.max(1, tMax), dir);
  }

  // ---- Which engines? ----
  usable(i) {
    return !this.dead[i] && (this.cmd.engines[i].on || this.startedAt[i] < 0);
  }

  // Engines to use when the current ones cannot do it (any more).
  backup() {
    const outer = [1, 2].filter((i) => this.usable(i));
    if (this.set.length === 1 && this.set[0] === 0 && outer.length === 2) return outer;
    const all = [0, 1, 2].filter((i) => this.usable(i));
    return all.length > this.set.filter((i) => !this.dead[i]).length ? all : null;
  }

  pickEngines(t) {
    const left = this.set.filter((i) => !this.dead[i]);
    if (left.length < this.set.length) {
      this.storm = false;
      if (this.phase === 'burn' && left.length) {
        // One of several failed: carry on with the rest, and bring in another one right away.
        const spare = [0, 1, 2].find((i) => !left.includes(i) && this.usable(i));
        this.set = left;
        if (spare !== undefined) {
          this.set = [...left, spare];
          this.start(t, [spare]);
        }
      } else {
        const outer = [1, 2].filter((i) => this.usable(i));
        this.set = outer.length === 2 ? outer : [0, 1, 2].filter((i) => this.usable(i)).slice(0, 2);
        this.phase = 'coast';
      }
      return;
    }
    // Still falling: one engine is gentler, three leave more control in strong wind.
    if (this.phase === 'coast' && this.set.length === 1 && t > 2.5) {
      this.worry = this.planner.trouble > TUNE.trouble ? this.worry + 1 / TUNE.controlRate : 0;
      if (this.worry < 0.6) return;
      if ([0, 1, 2].every((i) => this.usable(i))) {
        this.set = [0, 1, 2];
        this.storm = true;
        // The slower the last metres, the further the wind carries it. So come down briskly.
        this.sink = TUNE.stormSink;
        this.say(t, 'storm', 'Strong wind. Braking late and hard with three engines.');
      }
    }
    if (this.phase === 'coast' && this.storm) {
      // The wind grips the tall tube and tips it over. One engine cannot hold against a gale.
      const gale = Math.hypot(...this.wind10) > TUNE.gale;
      this.last = gale ? [1, 2] : [0];
      this.endShare = gale ? TUNE.galeEnd : TUNE.stormEnd;
      this.sink = gale ? TUNE.galeSink : TUNE.stormSink;
    }
  }

  // ---- The rest of the flight, step by step ----
  fallPath(time, h) {
    if (!(time > 0)) return [];
    const n = Math.max(1, Math.ceil(time / 0.8));
    const v = Math.max(20, -this.st.v[1]);
    return Array.from({ length: n }, (_, i) => ({ dt: time / n, y: this.nav.deck.y + h - v * time * ((i + 0.5) / n), v, T: 0, m: this.mp.m }));
  }

  brakePath(h, vUp, a0, a1) {
    const T = Math.max(0.05, this.tgo);
    const n = Math.max(4, Math.min(24, Math.ceil(T / 0.35)));
    const out = [];
    for (let i = 0; i < n; i++) {
      const x = ((i + 0.5) / n) * T;
      const v = Math.max(1, -(vUp + a0 * x + ((a1 - a0) * x * x) / (2 * T)));
      const y = this.nav.deck.y + Math.max(0, h + vUp * x + (a0 * x * x) / 2 + ((a1 - a0) * x ** 3) / (6 * T));
      const a = a0 + ((a1 - a0) * x) / T;
      const rho = 1.225 * Math.exp(-y / 9000);
      const drag = 0.5 * rho * v * v * (this.cfg.area * 0.5 + 4 * this.cfg.finArea * this.cfg.finDrag);
      out.push({ dt: T / n, y, v, T: Math.max(0, this.mp.m * (a + 9.8) - drag), m: this.mp.m });
    }
    return out;
  }

  // Attitude control: turn the nose towards `dir`, using whatever still works.
  steer(s, dt, dir) {
    const { st, mp, cfg: c } = this;
    const b = this.bNow;
    const x = cross(b, dir);
    const sn = norm(x);
    const ang = Math.atan2(sn, dot(b, dir));
    const err = qRotateInv(st.q, sn > 1e-9 ? scale(x, ang / sn) : [0, 0, 0]);
    const rate = [clamp(TUNE.kAngle * err[0], -TUNE.maxRate, TUNE.maxRate), 0, clamp(TUNE.kAngle * err[2], -TUNE.maxRate, TUNE.maxRate)];
    const I = [mp.it, mp.ir, mp.it];
    const kr = [TUNE.kRate, 1.2, TUNE.kRate];
    const off = this.offsetTorque();
    const want = [0, 1, 2].map((i) => I[i] * kr[i] * (rate[i] - st.w[i]) - this.dMoment[i] - off[i]);

    const eff = this.effectors(s, this.aeroNow);
    const u = eff.map(() => 0);
    let open = eff.map((_, i) => i);
    let rest = [...want];
    for (let pass = 0; pass < 2 && open.length; pass++) {
      const A = [[1, 0, 0], [0, 1, 0], [0, 0, 1]].map((r) => r.map((v) => v * 1e6));
      for (const i of open) {
        const { m, max } = eff[i];
        const w = max * max;
        for (let r = 0; r < 3; r++) for (let k = 0; k < 3; k++) A[r][k] += w * m[r] * m[k];
      }
      const l = solve3(A, rest);
      if (!l) break;
      for (const i of open) {
        const { m, max } = eff[i];
        u[i] = clamp(u[i] + max * max * dot(m, l), -max, max);
      }
      rest = [...want];
      eff.forEach((e, i) => { for (let k = 0; k < 3; k++) rest[k] -= e.m[k] * u[i]; });
      open = open.filter((i) => Math.abs(u[i]) < eff[i].max * 0.999);
    }

    const fins = [0, 0, 0, 0];
    const gimbal = [[0, 0], [0, 0], [0, 0]];
    eff.forEach((e, i) => {
      if (e.kind === 'fin') fins[e.i] = u[i];
      else gimbal[e.i][e.kind === 'gx' ? 0 : 1] = u[i];
    });
    // A failed actuator keeps its last command; the others work around it.
    for (let i = 0; i < 4; i++) if (this.stuck.fins[i]) fins[i] = s.fins[i];
    this.cmd.fins = fins;
    this.cmd.engines.forEach((e, i) => {
      e.gx = this.stuck.gimbal[i] ? s.gimbal[i][0] : gimbal[i][0];
      e.gz = this.stuck.gimbal[i] ? s.gimbal[i][1] : gimbal[i][1];
    });

    // Cold gas fills in what is left over.
    const cap = [c.rcsForce * (c.rcsHeight - mp.cg), c.rcsForce * c.diameter, c.rcsForce * (c.rcsHeight - mp.cg)];
    this.cmd.rcs = rest.map((r, i) => (Math.abs(r) > 0.6 * cap[i] ? Math.sign(r) : 0));
  }

  publish(s, h, vUp, load, dir) {
    this.view = {
      t: s.t, phase: this.phase, tgo: this.tgo, height: h, speed: vUp, load,
      r: this.st.r, v: this.st.v, q: this.st.q, dir,
      engines: this.set.length, deckY: this.nav.deck.y,
      wind: [this.wind[0], this.wind[2]], propellant: this.prop,
    };
  }

  // The path it currently intends to fly, for drawing.
  plan() {
    if (!this.st || this.phase === 'down' || !this.planner.p.n) return [];
    const b = this.st.r[1] - this.mp.cg;
    const out = [[this.st.r[0], b, this.st.r[2]]];
    const s = this.planner;
    const k = Math.acos(clamp(this.bNow[1], -1, 1)) / Math.max(1e-6, Math.hypot(this.bNow[0], this.bNow[2]));
    s.play({ x: this.st.r[0], z: this.st.r[2], vx: this.st.v[0], vz: this.st.v[2], lx: this.bNow[0] * k, lz: this.bNow[2] * k, rx: 0, rz: 0, bx: 0, bz: 0 }, s.x, s.z, {}, out);
    return out.map((p, i) => [p[0], i ? Math.min(p[1] + this.cfg.legDrop, out[Math.max(0, i - 1)][1]) : p[1], p[2]]);
  }
}
