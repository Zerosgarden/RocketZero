// Tries variations of the autopilot's tuning values and keeps what lands more often.
// Stops after `seconds` and remembers its state in the given file, so it can run in short portions.
// Usage: node scripts/tune.mjs state.json [seconds]
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { Pool } from './pool.mjs';
import { TUNE } from '../src/flight/autopilot.js';
import { PLAN } from '../src/flight/planner.js';

const [file, seconds = 50] = process.argv.slice(2);
const KEYS = {
  TUNE: ['kAngle', 'kRate', 'stormSink', 'stormEnd', 'trouble', 'handover', 'finishShare', 'finishPair', 'galeEnd', 'galeSink', 'galeUnder', 'lead', 'spare', 'planShare.2', 'endShare'],
  PLAN: ['wPlace', 'wOut', 'wLean', 'wTurn', 'intoWind', 'wCalm', 'wSmooth', 'torque', 'slew', 'stormTilt', 'endTilt', 'tiltPerSecond'],
};
const get = (t, g, k) => (k.includes('.') ? t[g][k.split('.')[0]][k.split('.')[1]] : t[g][k]);
const set = (t, g, k, v) => { if (k.includes('.')) t[g][k.split('.')[0]][k.split('.')[1]] = v; else t[g][k] = v; };
const copy = (x) => JSON.parse(JSON.stringify(x));

const CASES = [
  [20, { wind: 40 }], [12, { wind: 40, site: 'desert' }], [6, { wind: 30 }], [4, { wind: 20 }], [3, { wind: 10 }],
  [3, { wind: 15, fault: 'engineOut' }],
];
const jobsFor = (tune, seed0) => CASES.flatMap(([n, c], j) => Array.from({ length: n }, (_, i) => ({
  seed: seed0 + j * 100 + i, wind: c.wind, site: c.site, tune, limit: 45,
  faults: c.fault ? [[5 + ((i * 0.618) % 1) * 17, c.fault]] : [],
})));
const near = (x, s) => Math.exp(-((x / s) ** 2));
const mark = (o) => {
  const c = o.contact;
  if (o.landed) return 1 - 0.07 * Math.max(0, c.vertical - 3.5) + 0.05 * near(c.sideways, 3) + 0.05 * near(c.miss, 15);
  if (!c) return 0.12 * Math.exp(-Math.max(0, o.miss - 25) / 50);
  return 0.15 + 0.15 * near(c.vertical, 5) + 0.15 * near(c.sideways, 4) + 0.1 * near(c.tilt, 0.1);
};

const pool = new Pool();
const state = existsSync(file) ? JSON.parse(readFileSync(file)) : { best: { TUNE: copy(TUNE), PLAN: copy(PLAN) }, round: 0, size: 0.4 };
const until = performance.now() + seconds * 1000;
const all = Object.entries(KEYS).flatMap(([g, ks]) => ks.map((k) => [g, k]));
const rate = async (list, seed0) => {
  const r = await pool.run(list.flatMap((t) => jobsFor(t, seed0)), 2);
  const n = r.length / list.length;
  return list.map((_, i) => r.slice(i * n, (i + 1) * n).reduce((a, o) => a + mark(o), 0) / n);
};
let last;
while (performance.now() < until) {
  const seed0 = 100000 + state.round * 1000;
  const list = [state.best];
  for (let i = 0; i < 7; i++) {
    const t = copy(state.best);
    for (const [g, k] of all) if (Math.random() < 0.22) set(t, g, k, get(t, g, k) * Math.exp((Math.random() * 2 - 1) * state.size));
    t.TUNE.planShare[2] = Math.min(0.85, t.TUNE.planShare[2]);
    t.TUNE.finishShare = Math.min(0.92, t.TUNE.finishShare);
    t.PLAN.torque = Math.min(1.1, t.PLAN.torque);
    list.push(t);
  }
  const s1 = await rate(list, seed0);
  const top = s1.map((v, i) => [v, i]).sort((a, b) => b[0] - a[0]).slice(0, 2).map((x) => x[1]).filter((i) => i > 0);
  if (top.length) {
    // Check the promising ones again on fresh flights, against the current best
    // (the first round favours lucky ones, so only the second and third count)
    const again = [state.best, ...top.map((i) => list[i])];
    const s2 = await rate(again, seed0 + 300);
    const s3 = await rate(again, seed0 + 600);
    const sum = again.map((_, i) => s2[i] + s3[i]);
    const w = sum.indexOf(Math.max(...sum));
    if (w > 0) state.best = list[top[w - 1]];
    last = (Math.max(...sum) / 2).toFixed(3);
  } else last = s1[0].toFixed(3);
  state.round += 1;
  state.size = Math.max(0.12, state.size * 0.985);
}
pool.close();
writeFileSync(file, JSON.stringify(state, null, 1));
console.log('rounds', state.round, 'mark', last, JSON.stringify(Object.fromEntries(all.map(([g, k]) => [k, Number(get(state.best, g, k).toPrecision(3))]))));
