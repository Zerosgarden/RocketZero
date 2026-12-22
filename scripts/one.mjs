// Fly once and print a log. Usage: node scripts/one.mjs [seed] [wind] [sea]
import { Simulation } from '../src/core/sim.js';
const [seed = 1, wind = 5, sea = 0.3] = process.argv.slice(2).map(Number);
const sim = new Simulation({ seed, wind, sea });
const f = (x, n = 1) => x.toFixed(n).padStart(7);
let next = 0;
console.log('   t   height    vy     x      z     vx     vz   tilt  alpha  thr   tgo  load  navErr phase');
const out = sim.run(90, (s) => {
  if (s.t < next) return;
  next += s.autopilot.phase === 'coast' ? 1 : 0.5;
  const v = s.vehicle; const a = s.autopilot.view;
  const base = v.point([0, 0, 0]);
  if (!a.r) return;
  const e = Math.hypot(a.r[0] - v.r[0], a.r[2] - v.r[2]);
  console.log(s.t.toFixed(1).padStart(5), f(base[1] - 2.2 - s.env.deck.y), f(v.v[1]), f(base[0]), f(base[2]), f(v.v[0]), f(v.v[2]),
    f(v.tilt() * 57.3), f(v.aero.alpha * 57.3), v.engines.map((q) => (q.thrust / 1000).toFixed(0)).join('/'), f(a.tgo), f(a.load, 2), f(e, 2), a.phase);
});
for (const e of sim.autopilot.events) console.log(e.t.toFixed(2), e.text);
console.log(out);
