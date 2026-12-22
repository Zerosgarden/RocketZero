// Ties the real rocket, its sensors and the flight software together in fixed time steps.
import { DEG, makeRng, qFromRotVec, qMul, norm, sub } from './math.js';
import { NOMINAL } from './params.js';
import { SITES } from './sites.js';
import { Environment } from './environment.js';
import { Vehicle } from './vehicle.js';
import { Sensors, SENSOR_SPEC } from './sensors.js';
import { Autopilot } from '../flight/autopilot.js';

export const PHYSICS_RATE = 400; // Hz

// No two rockets are identical. The flight software only knows the design values.
export function buildRocket(rng, spread = 1) {
  const g = (s) => 1 + s * spread * Math.max(-2.5, Math.min(2.5, rng.gauss()));
  return {
    ...NOMINAL,
    dryMass: NOMINAL.dryMass * g(0.01),
    propellant: NOMINAL.propellant * g(0.05),
    dryCg: NOMINAL.dryCg + 0.25 * spread * rng.gauss(),
    dryInertia: NOMINAL.dryInertia * g(0.05),
    thrustVac: NOMINAL.thrustVac * g(0.01),
    ignitionDelay: NOMINAL.ignitionDelay * g(0.08),
    thrustLag: NOMINAL.thrustLag * g(0.1),
    dragScale: g(0.08),
    liftScale: g(0.1),
    finScale: g(0.1),
    misalign: [0.15 * DEG * spread * rng.gauss(), 0.15 * DEG * spread * rng.gauss()],
  };
}

export class Simulation {
  constructor({ seed = 1, wind = 5, sea = 0.3, site = 'ship', spread = 1, altitude = 4200, rate = PHYSICS_RATE, AutopilotClass = Autopilot } = {}) {
    this.seed = seed;
    const rng = makeRng(seed);
    this.rate = rate;
    this.dt = 1 / rate;
    this.t = 0;
    this.n = 0;
    this.env = new Environment(NOMINAL, rng, { wind, sea, site, windDir: rng.range(0, Math.PI * 2) });

    const p = buildRocket(rng, spread);
    // Start: falling engines first after the re-entry burn, roughly on course.
    const dir = rng.range(0, Math.PI * 2);
    const dist = rng.range(120, 260);
    const down = -rng.range(255, 280);
    const across = rng.range(8, 18);
    const v = [-Math.cos(dir) * across, down, -Math.sin(dir) * across];
    const lean = [Math.asin(v[2] / norm(v)) * -1, 0, Math.asin(v[0] / norm(v))];
    const q = qMul(qFromRotVec([lean[0] + 0.01 * rng.gauss(), 0, lean[2] + 0.01 * rng.gauss()]), qFromRotVec([0, rng.range(-0.3, 0.3), 0]));
    this.vehicle = new Vehicle(p, { r: [Math.cos(dir) * dist, altitude, Math.sin(dir) * dist], v, q });
    this.sensors = new Sensors(p, rng, this.vehicle);
    // The landing site is known before the flight: its position, height and how much room there is.
    this.autopilot = new AutopilotClass(NOMINAL, this.sensors.initialState(this.vehicle), { ...SITES[site], target: [0, 0] });
    this.cmd = structuredClone(this.autopilot.cmd);
    this.next = this.cmd;
    this.outcome = null; // { landed, ... }
    this.still = 0;
    this.log = []; // what the player did, and when
  }

  step() {
    const { dt, env, vehicle } = this;
    this.t += dt;
    this.n += 1;
    env.step(dt);
    env.updateTurbulence(vehicle.r[1], vehicle.aero.speed || 200, dt);
    if (vehicle.wreck) return;
    vehicle.step(dt, this.cmd, env);
    this.sensors.accumulate(vehicle, dt);
    const every = this.rate / SENSOR_SPEC.imuRate;
    if (this.n % every === 0) {
      // Commands take effect one computer cycle later.
      this.cmd = this.next;
      const packet = this.sensors.sample(vehicle, env, dt * every, this.t);
      this.next = structuredCloneCmd(this.autopilot.step(packet));
    }
    this.judge();
  }

  advance(seconds) {
    // Keep the remainder for next time, otherwise the clock would run fast or slow
    this.owed = (this.owed || 0) + seconds;
    while (this.owed >= this.dt - 1e-9) {
      this.owed -= this.dt;
      this.step();
    }
  }

  // Fly until the outcome is clear.
  run(limit = 90, onStep = null) {
    while (!this.outcome && this.t < limit) {
      this.step();
      if (onStep) onStep(this);
    }
    if (!this.outcome) this.outcome = { landed: false, how: 'timeout', ...this.vehicle.snapshot(this.env) };
    return this.outcome;
  }

  judge() {
    const { vehicle: v, env } = this;
    if (v.wreck) {
      if (!this.outcome) this.outcome = { landed: false, ...v.wreck };
      return;
    }
    const feet = v.legs.filter((l) => l.contact).length;
    const quiet =
      feet >= 2 &&
      norm(sub(v.pointVelocity([0, 0, 0]), [env.ship.vx, env.deck.vy, env.ship.vz])) < 0.8 &&
      norm(v.w) < 0.12 &&
      v.tilt() < 0.25 &&
      v.engines.every((e) => e.thrust === 0);
    this.still = quiet ? this.still + this.dt : 0;
    if (this.still > 2 && !this.outcome) {
      this.outcome = { landed: true, ...v.snapshot(env), contact: v.firstContact };
    }
  }
}

function structuredCloneCmd(c) {
  return {
    engines: c.engines.map((e) => ({ ...e })),
    fins: [...c.fins],
    rcs: [...c.rcs],
    legs: c.legs,
    anchor: c.anchor,
  };
}
