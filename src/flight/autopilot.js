// The flight software. It gets sensor packets and returns actuator commands, nothing else.
// It must never import the vehicle, the environment or the simulation (a test checks this).
import {
  DEG, clamp, add, sub, scale, cross, dot, norm, unit, qRotate, qRotateInv, solve3,
} from '../core/math.js';
import { massProperties, atmosphere, gravity, dragCoefficient } from '../core/params.js';
import { Navigator } from './navigator.js';

const FIN_AZIMUTH = [0, 90, 180, 270].map((d) => d * DEG);
const CENTRE = [0];
const PAIR = [1, 2];

export const TUNE = {
  controlRate: 50, // Hz
  touchdownSpeed: 1.0, // m/s, downwards
  // Plan the burn at this share of the thrust range. The rest is reserve in both directions.
  planShare: 0.62,
  planSharePair: 0.4,
  endShare: 0.116, // gentle at the end: the slower, the softer
  kAngle: 1.23,
  kRate: 3.75,
  maxRate: 9 * DEG,
  maxLoad: 283000, // Pa deg
  maxTilt: 19.4, // deg, during the burn
  endTilt: 4.75,
  tiltPerSecond: 4.74,
  arriveEarly: 1.43, // s before touchdown
  crossing: 0.985, // share of plan thrust at which the airflow counts as stronger
  upwind: 2.79, // s of wind drift to hold in reserve
  fastPos: 0.15, fastVel: 0.481, // steering with the airflow
  slowPos: 0.188, slowVel: 0.402, // steering with the engine
  useOf: 0.715, // share of the available side force to plan with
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
  constructor(cfg, init, target = [0, 0]) {
    this.cfg = cfg;
    this.nav = new Navigator(cfg, init);
    this.target = target; // GPS position the ship promised to hold
    this.phase = 'coast'; // coast | burn | down
    this.set = CENTRE; // engines in use
    this.closing = null; // engines to shut down once the new set is running
    this.burnStart = -1;
    this.count = 0;
    this.prop = cfg.propellant;
    this.wPrev = null;
    this.wDot = [0, 0, 0];
    this.wind = [0, 0, 0]; // estimated from how the airflow pushes the rocket around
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
    this.weakFor = 0;
    this.rescue = false;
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
    const kl = q * (c.area * c.liftSlopeBase + 2 * c.finArea * c.finLiftSlope);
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
      const kw = lag(s.dt, 0.9);
      for (const i of [0, 2]) {
        const step = clamp(this.dForce[i] / Math.max(perWind, 0.02), -25, 25);
        this.wind[i] = clamp(this.wind[i] + kw * step, -45, 45);
      }
    }

    // The same for torque
    const B = this.effectors(s, a);
    const M = [0, 0, 0];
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
  predictStop(share, set) {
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
    const bias = this.phase === 'coast' ? clamp(this.dForce[1], -3, 3) : 0;
    while (v < -TUNE.touchdownSpeed && t < 40) {
      const rho = 1.225 * Math.exp(-Math.max(0, y) / 9000);
      const pa = 101325 * Math.exp(-Math.max(0, y) / 8400);
      const up = t < c.ignitionDelay ? 0 : 1 - Math.exp(-(t - c.ignitionDelay) / c.thrustLag);
      const chamber = (c.chamberMin + share * (1 - c.chamberMin)) * up;
      const T = n * this.thrustOf(chamber, pa);
      const q = 0.5 * rho * v * v;
      const ct = q > 1 ? T / (q * c.area) : 10;
      const shield = 1 - c.plumeShield * Math.min(1, ct / 2);
      const D = q * (c.area * cd0 * shield + 4 * c.finArea * c.finDrag);
      const a = (T * cos + D) / m - gravity(y) + bias * (v / st.v[1]) ** 2;
      v += a * dt;
      y += v * dt;
      m -= n * c.mdotMax * chamber * dt;
      t += dt;
    }
    return { height: y - goal, time: t, distance: y0 - y };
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
      if (e.on && age > c.ignitionDelay + 0.7) {
        if (s.chamber[i] < 0.12) {
          if (!this.dead[i]) {
            this.dead[i] = true;
            this.stop([i]);
            this.say(t, `dead${i}`, i === 0 ? 'Centre engine is gone.' : 'Outer engine is gone.');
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

    // Lost the engines we were using? Fall back to the outer pair.
    const pairReady = PAIR.every((i) => !this.dead[i]) && this.startedAt[1] < 0;
    if (this.set === CENTRE && this.dead[0] && pairReady) {
      this.set = PAIR;
      this.phase = 'coast';
    }

    const n = this.set.length;
    const share0 = n === 1 ? TUNE.planShare : TUNE.planSharePair;
    const span = (share) => n * this.thrustOf(c.chamberMin + share * (1 - c.chamberMin), pa);
    const eff = this.set.reduce((a, i) => a + this.health[i], 0) / n;
    const live = this.set.some((i) => !this.dead[i]);
    const tMax = live ? span(1) * eff : 0;
    const tMin = live ? span(0) * eff : 0;

    if (this.phase === 'coast') {
      const p = this.predictStop(share0, this.set);
      this.tgo = clamp((h - p.distance) / Math.max(20, -st.v[1]), 0, 60) + p.time;
      this.say(t, 'coast', 'Falling. Steering with the grid fins.');
      if (p.height < 2 && live) {
        this.phase = 'burn';
        this.burnStart = t;
        this.start(t, this.set);
        this.say(t, `burn${n}`, n === 1 ? 'Landing burn. One engine.' : 'Lighting the two outer engines.');
      }
    }

    // ---- Vertical: reach touchdown speed exactly at the deck ----
    const goal = -TUNE.touchdownSpeed;
    let aUp = 0;
    let need = 0;
    if (this.phase === 'burn') {
      // Thrust answers late, so plan from where the rocket will be when it does.
      const ahead = c.thrustLag + 0.03;
      const aNow = (this.thrust.reduce((x, y) => x + y, 0) * this.bNow[1] + this.aeroNow.drag) / mp.m - g + this.dForce[1];
      const running = this.thrust.some((x) => x > 1e5);
      const vP = running ? Math.min(-0.2, vUp + aNow * ahead) : vUp;
      const hh = Math.max(0.05, running ? h + 0.5 * (vUp + vP) * ahead : h);
      const aEnd = Math.max(2, span(TUNE.endShare) / mp.m - g);
      const k = (Math.max(0, -vP) + 2 * TUNE.touchdownSpeed) / 3;
      const T = (-k + Math.sqrt(k * k + (2 * aEnd * hh) / 3)) / (aEnd / 3);
      this.tgo = clamp(T, 0.02, 60);
      aUp = (2 * (goal - vP)) / Math.max(this.tgo, 0.12) - aEnd;
      const steady = Math.max(0, vP * vP - goal * goal) / (2 * hh);
      need = mp.m * (steady + g - this.dForce[1] - this.aeroNow.drag * 0.6 / mp.m);

      // One engine is not enough any more. Keep it at full thrust, and hand over to the outer
      // pair at the moment from which the pair can stop exactly at the deck.
      if (this.set === CENTRE && pairReady && t - this.burnStart > 1.6) {
        this.weakFor = need > 0.96 * tMax ? this.weakFor + dt : 0;
        if (this.weakFor > 0.12) this.rescue = true;
        if (this.rescue && this.predictStop(TUNE.planSharePair, PAIR).height < 2) {
          this.start(t, PAIR);
          this.closing = t;
          this.set = PAIR;
          this.say(t, 'rescue', 'One engine is not enough. Lighting the other two.');
        }
      }
      if (this.closing !== null && this.thrust[1] + this.thrust[2] > 0.5 * c.thrustSL) {
        this.stop(CENTRE);
        this.closing = null;
      }
    }

    // ---- Sideways: arrive over the target, standing still and upright ----
    // Be there a little early; the last seconds are for standing upright.
    // Somewhere on the way down, leaning changes its effect: falling fast, the airflow pushes a
    // leaning rocket one way; slower, its own thrust pushes it the other way. In between nothing
    // works for a moment and the wind has its way. So: be in place before that, a little upwind.
    const plan = span(share0) * eff;
    const before = plan > 0 && this.aeroNow.kl > TUNE.crossing * plan;
    const aim = [...this.target];
    let early = TUNE.arriveEarly;
    if (before) {
      const vCross = this.aeroNow.speed * Math.sqrt(plan / this.aeroNow.kl);
      early = vCross / Math.max(4, plan / mp.m - g);
      aim[0] -= this.wind[0] * TUNE.upwind;
      aim[1] -= this.wind[2] * TUNE.upwind;
    }
    // Speed profile: as fast as can still be stopped, both in distance and in time.
    const left = Math.max(0, this.tgo - early);
    const brake = clamp((TUNE.useOf * this.sideForce(before ? 0 : plan)) / mp.m, 0.6, 6);
    const kPos = before ? TUNE.fastPos : TUNE.slowPos;
    const kVel = before ? TUNE.fastVel : TUNE.slowVel;
    const ox = aim[0] - st.r[0];
    const oz = aim[1] - st.r[2];
    const off = Math.hypot(ox, oz);
    const vWant = Math.min(kPos * off, Math.sqrt(2 * brake * off), brake * left + 0.3);
    const ux = off > 0.01 ? ox / off : 0;
    const uz = off > 0.01 ? oz / off : 0;
    const ax = kVel * (vWant * ux - st.v[0]);
    const az = kVel * (vWant * uz - st.v[2]);

    // ---- Turn the wanted acceleration into a lean angle ----
    // Falling fast, the airflow pushes a leaning rocket the opposite way to its thrust.
    const a = this.aeroNow;
    const thrust = this.phase === 'burn' ? clamp(mp.m * (aUp + g - this.dForce[1]), tMin, tMax) : 0;
    const push = this.phase === 'burn' ? Math.max(thrust, this.thrust.reduce((x, y) => x + y, 0) * 0.5) : 0;
    const want = [ax - this.dForce[0], az - this.dForce[2]];
    const missing = want.map((x, i) => mp.m * x - (push + a.drag) * a.e[i * 2]);
    const F = Math.hypot(missing[0], missing[1]);
    // Bending load limit: angle to the airflow times air pressure, as on real launchers.
    const alphaMax = clamp(TUNE.maxLoad / Math.max(a.q, 1), 0, 60) * DEG;
    const net = push - a.kl;
    let alpha;
    if (net > 0) {
      // Thrust wins: lean towards the target. Leaning further than `peak` would push it back again.
      const peak = Math.min(net / (2 * a.kc + 1), alphaMax);
      const root = net * net - 4 * a.kc * F;
      alpha = root > 0 ? Math.min((2 * F) / (net + Math.sqrt(root)), 0.9 * peak) : 0.9 * peak;
    } else {
      // Airflow wins: lean away from the target. Fade out where the two effects cancel.
      const fade = push > 0 ? clamp(-net / (0.3 * push), 0, 1) : 1;
      const root = Math.sqrt(net * net + 4 * a.kc * F);
      alpha = -Math.min((net + root) / (2 * a.kc + 1), alphaMax) * fade;
    }
    const lean = missing.map((x, i) => a.e[i * 2] + (alpha * x) / Math.max(F, 1));
    const tiltMax = this.phase === 'burn' ? clamp(TUNE.endTilt + TUNE.tiltPerSecond * this.tgo, 0, TUNE.maxTilt) * DEG : 25 * DEG;
    const ln = Math.hypot(lean[0], lean[1]);
    if (ln > Math.sin(tiltMax)) {
      lean[0] *= Math.sin(tiltMax) / ln;
      lean[1] *= Math.sin(tiltMax) / ln;
    }
    const dir = [lean[0], Math.sqrt(Math.max(0.1, 1 - lean[0] ** 2 - lean[1] ** 2)), lean[1]];

    // ---- Throttle ----
    if (this.phase === 'burn') {
      const along = Math.max(0.85, this.bNow[1]);
      const drag = (this.aeroNow.drag * this.aeroNow.e[1]) / mp.m;
      const force = (mp.m * (aUp + g - this.dForce[1] - drag)) / along;
      const others = this.closing !== null ? this.thrust[0] : 0;
      const each = clamp((force - others) / n / Math.max(0.3, eff), 0, c.thrustSL * 1.1);
      const chamber = clamp((each + pa * c.nozzleArea) / c.thrustVac, c.chamberMin, 1);
      for (const i of this.set) this.cmd.engines[i].throttle = chamber;
      if (this.rescue && !this.dead[0]) this.cmd.engines[0].throttle = 1;

      const slow = vUp > -TUNE.touchdownSpeed * 0.4;
      if (contacts >= 2 || (contacts >= 1 && vUp > -1.6) || (slow && h < 1.5) || vUp > 0.4) {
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

    this.steer(s, dt, unit(dir));
    this.publish(s, h, vUp, need / Math.max(1, tMax), dir);
  }

  // Largest side force we could get right now by leaning, for a given engine thrust.
  sideForce(thrust) {
    const a = this.aeroNow;
    const limit = Math.min((TUNE.maxLoad / Math.max(a.q, 1)) * DEG, TUNE.maxTilt * DEG);
    const net = thrust - a.kl;
    if (net <= 0) return -net * limit + a.kc * limit * limit;
    const x = Math.min(limit, net / (2 * a.kc + 1));
    return net * x - a.kc * x * x;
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
    const want = [0, 1, 2].map((i) => I[i] * kr[i] * (rate[i] - st.w[i]) - this.dMoment[i]);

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
  plan(points = 40) {
    const { st, mp } = this;
    if (!st || this.phase === 'down') return [];
    const base = st.r[1] - mp.cg;
    const T = Math.max(0.3, this.tgo);
    const end = [this.target[0], this.nav.deck.y + this.cfg.legDrop, this.target[1]];
    const out = [];
    const r0 = [st.r[0], base, st.r[2]];
    const vT = [0, -TUNE.touchdownSpeed, 0];
    for (let i = 0; i <= points; i++) {
      const u = i / points;
      const h00 = 2 * u ** 3 - 3 * u ** 2 + 1;
      const h10 = u ** 3 - 2 * u ** 2 + u;
      const h01 = -2 * u ** 3 + 3 * u ** 2;
      const h11 = u ** 3 - u ** 2;
      out.push([0, 1, 2].map((k) => h00 * r0[k] + h10 * T * st.v[k] + h01 * end[k] + h11 * T * vT[k]));
    }
    return out;
  }
}
