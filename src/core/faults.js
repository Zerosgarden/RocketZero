// Everything the player can do to the rocket. Each one is a physical event, never a rule change.
import { clamp } from './math.js';

export const FAULTS = {
  gust: (sim) => sim.env.gust(20, 2.6),
  // A shove: `f` in newtons (world frame), at height `h` on the body.
  shove: (sim, { f, h = 21, time = 0.35 }) => sim.vehicle.pushes.push({ f, h, until: sim.vehicle.t + time }),
  engineOut: (sim) => {
    const e = sim.vehicle.engines[0];
    e.state = 'dead';
    e.starts = 0;
  },
  engineWeak: (sim, { left = 0.7 } = {}) => sim.vehicle.engines.forEach((e) => { e.health = Math.min(e.health, left); }),
  gimbalStuck: (sim) => { sim.vehicle.engines[0].stuck = true; },
  finStuck: (sim, { i = 0 } = {}) => { sim.vehicle.fins[i].stuck = true; },
  gpsOut: (sim) => { sim.sensors.gpsOk = false; },
  leak: (sim, { rate = 90 } = {}) => { sim.vehicle.leak = rate; },
  shipAdrift: (sim, { on = true } = {}) => { sim.env.ship.adrift = on; },
  wind: (sim, { speed }) => { sim.env.wind10 = clamp(speed, 0, 45); },
  sea: (sim, { state }) => { sim.env.seaGoal = clamp(state, 0, 1); },
};

export function sabotage(sim, name, options) {
  if (sim.vehicle.wreck) return;
  FAULTS[name](sim, options);
  sim.log.push({ t: sim.t, name, options });
}
