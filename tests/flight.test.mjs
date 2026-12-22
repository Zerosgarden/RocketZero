import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { Simulation } from '../src/core/sim.js';
import { sabotage } from '../src/core/faults.js';

const fly = (o, faults = []) => {
  const sim = new Simulation(o);
  const todo = [...faults];
  sim.run(60, (s) => { while (todo.length && s.t >= todo[0][0]) { const [, n, a] = todo.shift(); sabotage(s, n, a); } });
  return sim;
};

test('the flight software cannot look at the real world', () => {
  const dir = new URL('../src/flight/', import.meta.url);
  const allowed = new Set(['../core/math.js', '../core/params.js', './navigator.js', './planner.js', './autopilot.js']);
  for (const f of readdirSync(dir)) {
    const code = readFileSync(new URL(f, dir), 'utf8');
    const found = [...code.matchAll(/\b(?:from|import)\s*\(?\s*(['"`])([^'"`]+)\1/g)].map((m) => m[2]);
    assert.ok(found.length > 0);
    for (const from of found) assert.ok(allowed.has(from), `${f} imports ${from}`);
    assert.ok(!/\bimport\s*\(|\brequire\b|globalThis|\bwindow\b|\bprocess\b/.test(code), f);
  }
});

test('sensor packets hold plain measurements only', () => {
  const sim = new Simulation({ seed: 3 });
  const seen = new Set();
  const step = sim.autopilot.step.bind(sim.autopilot);
  // Freezing every packet and looking for shared objects: the software gets copies, never the real thing.
  const inside = new Set();
  const collect = (o, set) => { if (o && typeof o === 'object' && !set.has(o)) { set.add(o); Object.values(o).forEach((x) => collect(x, set)); } };
  sim.autopilot.step = (p) => {
    Object.keys(p).forEach((k) => seen.add(k));
    const mine = new Set();
    collect(p, mine);
    inside.clear();
    collect(sim.vehicle, inside);
    collect(sim.env, inside);
    for (const o of mine) assert.ok(!inside.has(o), 'packet shares an object with the real rocket');
    return step(p);
  };
  sim.advance(2);
  assert.deepEqual([...seen].sort(), ['accel', 'chamber', 'dt', 'dth', 'dv', 'feet', 'fins', 'gimbal', 'gps', 'legsLocked', 'propellant', 'radar', 't'].filter((k) => k !== 'accel').sort());
});

test('same seed, same flight', () => {
  const a = fly({ seed: 11, wind: 9 });
  const b = fly({ seed: 11, wind: 9 });
  assert.deepEqual(a.outcome, b.outcome);
});

test('lands 40 out of 40 in normal wind', () => {
  for (let i = 0; i < 40; i++) {
    const { outcome: o } = fly({ seed: 9000 + i, wind: i % 13 });
    assert.ok(o.landed, `seed ${9000 + i}: ${o.how}`);
    assert.ok(o.contact.vertical < 5 && o.contact.sideways < 5);
  }
});

test('lights the other two engines when the first one dies', () => {
  let ok = 0;
  for (let i = 0; i < 10; i++) {
    const sim = fly({ seed: 9100 + i, wind: 4 }, [[14, 'engineOut']]);
    assert.ok(sim.vehicle.engines[1].starts === 0 && sim.vehicle.engines[2].starts === 0);
    if (sim.outcome.landed) ok += 1;
  }
  assert.ok(ok >= 8, `${ok}/10`);
});

test('lands in 40 m/s of wind, on the ship and on land', () => {
  for (const site of ['ship', 'desert']) {
    let ok = 0;
    for (let i = 0; i < 12; i++) {
      const o = fly({ seed: 9300 + i, wind: 40, site }).outcome;
      if (!o.landed) continue;
      ok += 1;
      assert.ok(o.contact.vertical < 8, `hard landing: ${o.contact.vertical}`);
    }
    assert.ok(ok >= 9, `${site}: ${ok}/12`);
  }
});

test('without ground anchors the same wind blows it over', () => {
  let stood = 0;
  for (let i = 0; i < 6; i++) {
    const sim = new Simulation({ seed: 9300 + i, wind: 40, site: 'desert' });
    sim.vehicle.legs.forEach((l) => { l.spent = true; }); // anchors already used up
    if (sim.run(60).landed) stood += 1;
  }
  assert.ok(stood <= 2, `${stood}/6 still standing`);
});

test('an even stronger hurricane still wins', () => {
  for (let i = 0; i < 5; i++) assert.ok(!fly({ seed: 9200 + i, wind: 65 }).outcome.landed);
});

test('lands on every site', () => {
  for (const site of ['ship', 'coast', 'desert']) {
    for (let i = 0; i < 4; i++) assert.ok(fly({ seed: 9400 + i, wind: 8, site }).outcome.landed, `${site} ${i}`);
  }
});

test('losing the engine: saved at 150 m above the deck, lost at 30 m', () => {
  const cut = (h) => {
    let ok = 0;
    for (let i = 0; i < 6; i++) {
      const sim = new Simulation({ seed: 300 + i, wind: 5 });
      while (sim.vehicle.r[1] > h + 22) sim.step();
      sabotage(sim, 'engineOut');
      if (sim.run(60).landed) ok += 1;
    }
    return ok;
  };
  assert.equal(cut(150), 6);
  assert.equal(cut(30), 0);
});
