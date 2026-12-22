import test from 'node:test';
import assert from 'node:assert/strict';
import { Vehicle } from '../src/core/vehicle.js';
import { Environment } from '../src/core/environment.js';
import { buildRocket } from '../src/core/sim.js';
import { NOMINAL, G0, massProperties, atmosphere } from '../src/core/params.js';
import { makeRng, qRotate, qRotateInv, qFromRotVec, solve3, norm } from '../src/core/math.js';

const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg || ''} ${a} vs ${b} (±${tol})`);
const idle = () => ({
  engines: [0, 1, 2].map(() => ({ on: false, throttle: 0, gx: 0, gz: 0 })), fins: [0, 0, 0, 0], rcs: [0, 0, 0], legs: false,
});
const rocket = () => buildRocket(makeRng(1), 0);
const world = (over = {}) => {
  const env = new Environment(NOMINAL, makeRng(2), { wind: 0, sea: 0 });
  return Object.assign(env, over);
};
const vacuum = { air: () => ({ p: 0, rho: 0, a: 300 }) };
const start = (o = {}) => ({ r: [0, 5000, 0], v: [0, 0, 0], q: [0, 0, 0, 1], ...o });

test('free fall in a vacuum follows g t² / 2', () => {
  const env = world({ ...vacuum, gravity: () => G0 });
  const v = new Vehicle(rocket(), start());
  for (let i = 0; i < 4000; i++) v.step(1 / 400, idle(), env);
  near(v.v[1], -G0 * 10, 1e-6);
  near(v.r[1], 5000 - 0.5 * G0 * 100, 0.15);
});

test('engine burn matches the rocket equation', () => {
  const env = world({ ...vacuum, gravity: () => 0 });
  const v = new Vehicle(rocket(), start());
  const cmd = idle();
  cmd.engines[0] = { on: true, throttle: 1, gx: 0, gz: 0 };
  const m0 = massProperties(v.p, v.prop).m;
  for (let i = 0; i < 4000; i++) v.step(1 / 400, cmd, env);
  const m1 = massProperties(v.p, v.prop).m;
  near(v.v[1], 311 * G0 * Math.log(m0 / m1), 0.05);
});

test('spinning without forces keeps its angular momentum', () => {
  const env = world({ ...vacuum, gravity: () => 0 });
  const v = new Vehicle(rocket(), start({ w: [0.2, 0.5, -0.1] }));
  const L = () => qRotate(v.q, [v.w[0] * v.mp.it, v.w[1] * v.mp.ir, v.w[2] * v.mp.it]);
  const a = L();
  for (let i = 0; i < 8000; i++) v.step(1 / 400, idle(), env);
  const b = L();
  near(norm([a[0] - b[0], a[1] - b[1], a[2] - b[2]]) / norm(a), 0, 0.0005);
});

test('swivelling the engine turns the rocket the right way', () => {
  const env = world({ ...vacuum, gravity: () => 0 });
  const v = new Vehicle(rocket(), start());
  const cmd = idle();
  cmd.engines[0] = { on: true, throttle: 1, gx: 0.05, gz: 0 };
  for (let i = 0; i < 800; i++) v.step(1 / 400, cmd, env);
  // Pushing the tail towards +x tips the nose towards -x.
  assert.ok(qRotate(v.q, [0, 1, 0])[0] < -0.001);
});

test('falling engines first is aerodynamically stable with the grid fins', () => {
  const env = world();
  const v = new Vehicle(rocket(), start({ v: [0, -230, 0], q: qFromRotVec([0.08, 0, 0]) }));
  for (let i = 0; i < 3200; i++) v.step(1 / 400, idle(), env);
  assert.ok(v.aero.alpha < 0.08, `angle ${v.aero.alpha}`);
});

test('drag brings it to a steady speed where drag equals weight', () => {
  const env = world({ air: () => atmosphere(0), gravity: () => G0 });
  const v = new Vehicle(rocket(), start({ v: [0, -230, 0] }));
  for (let i = 0; i < 24000; i++) v.step(1 / 400, idle(), env);
  const p = v.p;
  const speed = -v.v[1];
  const cd = (v.mp.m * G0) / (0.5 * 1.225 * speed ** 2 * p.area);
  assert.ok(speed > 150 && speed < 220, `speed ${speed}`);
  assert.ok(cd > 1 && cd < 1.6, `cd ${cd}`);
});

test('it cannot hover: smallest thrust is more than the weight', () => {
  const T = NOMINAL.chamberMin * NOMINAL.thrustVac - 101325 * NOMINAL.nozzleArea;
  near(T, 0.4 * NOMINAL.thrustSL, 1);
  assert.ok(T > (NOMINAL.dryMass + NOMINAL.propellant) * G0);
});

test('published thrust figures agree with the published nozzle size', () => {
  const d = Math.sqrt((4 * NOMINAL.nozzleArea) / Math.PI);
  near(d, 0.92, 0.03);
  near((NOMINAL.thrustVac - NOMINAL.thrustSL) / 101325, NOMINAL.nozzleArea, 0.001);
});

test('halving the time step changes a fall by centimetres', () => {
  const fall = (rate) => {
    const env = world();
    env.wind10 = 8; // steady wind, no turbulence
    const v = new Vehicle(rocket(), start({ v: [5, -240, 0], q: qFromRotVec([0.05, 0, 0.03]) }));
    const cmd = idle();
    cmd.fins = [0.05, 0, -0.05, 0];
    for (let i = 0; i < 8 * rate; i++) v.step(1 / rate, cmd, env);
    return v.r;
  };
  const a = fall(400);
  const b = fall(1600);
  near(norm([a[0] - b[0], a[1] - b[1], a[2] - b[2]]), 0, 0.6);
});

test('it stands still on the deck and does not gain energy', () => {
  const env = world();
  const cgHeight = massProperties(rocket(), rocket().propellant).cg;
  const v = new Vehicle(rocket(), start({ r: [0, NOMINAL.deckHeight + NOMINAL.legDrop + cgHeight + 0.2, 0], q: qFromRotVec([0.03, 0, 0]) }));
  v.legDeploy = 1;
  for (let i = 0; i < 8000; i++) { env.step(1 / 400); v.step(1 / 400, idle(), env); }
  assert.equal(v.wreck, null);
  assert.ok(norm(v.v) < 0.01 && norm(v.w) < 0.001, `${norm(v.v)} ${norm(v.w)}`);
});

test('math helpers', () => {
  const q = qFromRotVec([0.3, -0.2, 0.9]);
  const a = [1, 2, 3];
  const b = qRotateInv(q, qRotate(q, a));
  a.forEach((x, i) => near(x, b[i], 1e-12));
  const x = solve3([[2, 1, 0], [1, 3, 1], [0, 1, 4]], [4, 10, 14]);
  [1, 2, 3].forEach((e, i) => near(x[i], e, 1e-9));
});
