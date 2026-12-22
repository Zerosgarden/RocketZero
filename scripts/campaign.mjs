// Monte Carlo campaign: many flights, each with a different rocket, wind, start and sensors.
// Usage: node scripts/campaign.mjs [flights per case] [first seed] [ship|coast|desert] [wind|all]
import { Pool } from './pool.mjs';

const pct = (xs, p) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))] : NaN;
};
const D = 57.29578;
const [n = 100, seed0 = 1000] = process.argv.slice(2, 4).map(Number);
const [site = 'ship', only = 'all'] = process.argv.slice(4);
const at = (t) => (i) => t[0] + ((i * 0.618034) % 1) * (t[1] - t[0]); // spread the moment evenly

const CASES = [
  ...[0, 10, 20, 30, 40, 50, 60, 70].map((w) => ({ name: `wind ${w} m/s`, wind: w })),
  { name: 'wind 40, engine out', wind: 40, f: (i) => [[at([5, 24])(i), 'engineOut']] },
  { name: 'two engines out', wind: 5, f: (i) => [[at([5, 20])(i), 'engineOut'], [at([5, 20])(i) + 1.5, 'engineOut']] },
  { name: 'rough sea', wind: 8, sea: 1 },
  { name: 'centre engine out, falling', wind: 5, f: (i) => [[at([1, 9])(i), 'engineOut']] },
  { name: 'centre engine out, burning', wind: 5, f: (i) => [[at([12, 24])(i), 'engineOut']] },
  { name: 'thrust down to 70 %', wind: 5, f: (i) => [[at([5, 20])(i), 'engineWeak', { left: 0.7 }]] },
  { name: 'one fin stuck', wind: 5, f: (i) => [[at([1, 15])(i), 'finStuck']] },
  { name: 'engine swivel stuck', wind: 5, f: (i) => [[at([12, 22])(i), 'gimbalStuck']] },
  { name: 'GPS lost', wind: 5, f: (i) => [[at([1, 20])(i), 'gpsOut']] },
  { name: 'gust', wind: 8, f: (i) => [[at([5, 23])(i), 'gust']] },
  { name: 'fuel leak', wind: 5, f: (i) => [[at([1, 12])(i), 'leak']] },
  { name: 'no radar', wind: 5, f: (i) => [[at([1, 20])(i), 'radarOut']] },
  { name: 'ship adrift', wind: 5, f: (i) => [[at([1, 20])(i), 'shipAdrift']] },
].filter((c) => (only === 'all' || c.name.startsWith(only)) && !(site !== 'ship' && /sea|ship/.test(c.name)));

const jobs = CASES.flatMap((c) => Array.from({ length: n }, (_, i) => ({
  seed: seed0 + i, wind: c.wind, sea: c.sea ?? 0.3, site, faults: c.f ? c.f(i) : [],
})));
const pool = new Pool();
const t0 = performance.now();
const res = await pool.run(jobs);
pool.close();

console.log(`${'case'.padEnd(29)}landed   down m/s     side m/s     tilt deg     miss m       fuel   failures`);
CASES.forEach((c, k) => {
  const r = res.slice(k * n, (k + 1) * n);
  const ok = r.filter((x) => x.landed);
  const col = (g, d = 1) => `${pct(ok.map(g), 50).toFixed(d)} / ${pct(ok.map(g), 95).toFixed(d)}`.padEnd(13);
  const how = {};
  for (const x of r) if (!x.landed) how[x.how] = (how[x.how] || 0) + 1;
  console.log(`${c.name.padEnd(29)}${`${Math.round((100 * ok.length) / n)} %`.padEnd(9)}${col((x) => x.contact.vertical)}${col((x) => x.contact.sideways)}${col((x) => x.contact.tilt * D)}${col((x) => x.contact.miss)}${pct(ok.map((x) => x.contact.propellant), 0).toFixed(0).padEnd(7)}${JSON.stringify(how)} ${r.filter((x) => !x.landed).slice(0, 4).map((x) => x.seed)}`);
});
console.log(`${jobs.length} flights in ${((performance.now() - t0) / 1000).toFixed(0)} s`);
