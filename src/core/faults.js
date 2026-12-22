// Everything the player can do to the rocket. Each one is a physical event, never a rule change.
import { clamp } from './math.js';

export const FAULTS = {
  gust: (sim) => sim.env.gust(20, 2.6),
  // Holding on to the rocket. The force itself is set every frame while the player pulls.
  grab: (sim, { h }) => { sim.vehicle.pull = { f: [0, 0, 0], h }; },
  // A shove: `f` in newtons (world frame), at height `h` on the body.
  shove: (sim, { f, h = 21, time = 0.35 }) => sim.vehicle.pushes.push({ f, h, until: sim.vehicle.t + time }),
  // Kills an engine that is burning, or else the next one it would use. Can be done three times.
  engineOut: (sim) => {
    const all = sim.vehicle.engines;
    const alive = (e) => e.state !== 'dead' && (e.starts > 0 || e.state !== 'off');
    const e = all.find((x) => x.state === 'running' || x.state === 'starting') || sim.autopilot.set.map((i) => all[i]).find(alive) || all.find(alive);
    if (!e) return;
    e.state = 'dead';
    e.starts = 0;
  },
  engineWeak: (sim, { left = 0.7 } = {}) => sim.vehicle.engines.forEach((e) => { e.health = Math.min(e.health, left); }),
  gimbalStuck: (sim) => {
    const all = sim.vehicle.engines;
    (all.find((x) => x.state === 'running') || all[sim.autopilot.set[0]]).stuck = true;
  },
  finStuck: (sim, { i = 0 } = {}) => { sim.vehicle.fins[i].stuck = true; },
  radarOut: (sim) => { sim.sensors.radarOk = false; },
  gpsOut: (sim) => { sim.sensors.gpsOk = false; },
  leak: (sim, { rate = 90 } = {}) => { sim.vehicle.leak = rate; },
  shipAdrift: (sim, { on = true } = {}) => { sim.env.ship.adrift = on; },
  wind: (sim, { speed }) => { sim.env.wind10 = clamp(speed, 0, 90); },
  sea: (sim, { state }) => { sim.env.seaGoal = clamp(state, 0, 1); },
};

export function sabotage(sim, name, options) {
  if (sim.vehicle.wreck) return;
  FAULTS[name](sim, options);
  sim.log.push({ t: sim.t, name, options });
}
