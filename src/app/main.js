import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { Simulation } from '../core/sim.js';
import { NOMINAL } from '../core/params.js';
import { sabotage } from '../core/faults.js';
import { createSky, createSea, createClouds, SUN } from './world.js';
import { createShip } from './ship.js';
import { RocketModel } from './rocket.js';
import { Fire } from './fire.js';
import { Director, SHOVE_MAX } from './camera.js';
import { PlanLine, WindStreaks } from './lines.js';
import { explain } from './explain.js';

const $ = (id) => document.getElementById(id);
const query = new URLSearchParams(location.search);

// ---- Scene ----
const canvas = $('view');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.12;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(42, 1, 0.8, 60000);

const sky = createSky();
const sea = createSea();
const clouds = createClouds();
scene.add(sky, sea, clouds);
{
  const pm = new THREE.PMREMGenerator(renderer);
  const s = new THREE.Scene();
  s.add(createSky());
  scene.environment = pm.fromScene(s, 0.02, 1, 50000).texture;
  scene.environmentIntensity = 1.15;
}
scene.add(new THREE.HemisphereLight(0x5b6f9e, 0x1a2230, 1.5));
const sun = new THREE.DirectionalLight(0xffa565, 4.6);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -70, right: 70, top: 70, bottom: -70, near: 10, far: 700 });
sun.shadow.bias = -0.0006;
sun.shadow.normalBias = 0.05;
scene.add(sun, sun.target);
const ship = createShip(NOMINAL);
scene.add(ship);
const model = new RocketModel(NOMINAL);
scene.add(model.group);
const fire = new Fire(scene, model);
const plan = new PlanLine();
const streaks = new WindStreaks();
scene.add(plan.mesh, streaks.mesh);
const director = new Director(camera, canvas);

const target = new THREE.WebGLRenderTarget(8, 8, { type: THREE.HalfFloatType, samples: 4 });
const composer = new EffectComposer(renderer, target);
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.42, 0.7, 1.0);
composer.addPass(bloom);
composer.addPass(new OutputPass());

let ratio = Math.min(devicePixelRatio || 1, 2);
function resize() {
  const w = innerWidth;
  const h = innerHeight;
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.setPixelRatio(ratio);
  renderer.setSize(w, h, false);
  composer.setPixelRatio(ratio);
  composer.setSize(w, h);
}
addEventListener('resize', resize);
resize();

// ---- Flight ----
const store = { get: () => { try { return JSON.parse(localStorage.getItem('hoverslam')) || {}; } catch { return {}; } }, set: (v) => { try { localStorage.setItem('hoverslam', JSON.stringify(v)); } catch { /* private mode */ } } };
const score = { rocket: 0, you: 0, ...store.get() };
let sim;
let wind = 5;
let heard = 0;
let bang = false;
let overAt = null;
let clock = 0;

const ICON = {
  gust: '<path d="M3 9h11a3 3 0 1 0-3-3M3 13h15a3 3 0 1 1-3 3M3 17h7"/>',
  engineOut: '<path d="M9 3h6l3 9H6zM5 20 19 6M9 15l-1 3M12 15v3"/>',
  engineWeak: '<path d="M9 3h6l3 9H6zM12 15v2M9 15v1M15 15v1"/>',
  gimbalStuck: '<path d="M9 3h6l3 9H6zM4 17h16M4 21h16M8 17v4M12 17v4M16 17v4"/>',
  finStuck: '<path d="M4 6h16v9H4zM9 6v9M15 6v9M4 10.500h16M8 20h8"/>',
  gpsOut: '<path d="M12 21v-5M8 21h8M5 11a7 7 0 0 1 7-7M8.500 11A3.500 3.500 0 0 1 12 7.500M4 20 20 4"/>',
  leak: '<path d="M12 3s6 6.500 6 11a6 6 0 0 1-12 0c0-4.500 6-11 6-11zM9.500 14.500A2.500 2.500 0 0 0 12 17"/>',
  shipAdrift: '<path d="M3 13h18l-3 5H6zM8 13V8h6v5M2 21c2 0 2-1 4-1s2 1 4 1 2-1 4-1 2 1 4 1 2-1 4-1"/>',
};
const ACTS = [
  ['gust', 'Gust', true], ['engineOut', 'Engine out'], ['engineWeak', 'Weak thrust'], ['gimbalStuck', 'Stuck nozzle'],
  ['finStuck', 'Stuck fin'], ['gpsOut', 'No GPS'], ['leak', 'Fuel leak'], ['shipAdrift', 'Ship adrift'],
];
const buttons = ACTS.map(([name, label, again], i) => {
  const b = document.createElement('button');
  b.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${ICON[name]}</svg>${label}`;
  b.title = `${label} (${i + 1})`;
  b.addEventListener('click', () => act(name, again, b));
  $('acts').append(b);
  return b;
});

function height() {
  const b = sim.vehicle.point([0, -NOMINAL.legDrop, 0]);
  return b[1] - sim.env.deck.y;
}

function act(name, again, b) {
  if (sim.outcome || sim.vehicle.wreck || b.dataset.done !== undefined) return;
  sabotage(sim, name);
  sim.log.at(-1).height = height();
  if (again) { b.dataset.used = ''; setTimeout(() => delete b.dataset.used, 500); } else b.dataset.done = '';
  $('intro').classList.add('off');
}

function restart(seed = Math.floor(Math.random() * 1e9)) {
  sim = new Simulation({ seed, wind, sea: 0.3 });
  fire.reset();
  model.group.visible = true;
  heard = 0;
  bang = false;
  overAt = null;
  buttons.forEach((b) => { delete b.dataset.done; delete b.dataset.used; });
  $('end').hidden = true;
  document.body.classList.remove('over');
  $('say').textContent = '';
  director.restart();
}

function finish() {
  const e = explain(sim, wind);
  if (sim.outcome.landed) score.rocket += 1; else score.you += 1;
  store.set(score);
  $('e-title').textContent = e.title;
  $('e-why').textContent = e.why;
  $('e-score').textContent = `Rocket ${score.rocket}, you ${score.you}`;
  $('end').hidden = false;
  document.body.classList.add('over');
}

// ---- Input ----
$('w-in').addEventListener('input', (ev) => {
  wind = Number(ev.target.value);
  $('w-out').textContent = wind;
  ev.target.style.setProperty('--fill', `${(wind / 40) * 100}%`);
  if (!sim.outcome) sim.env.wind10 = wind;
});
$('again').addEventListener('click', () => restart());
document.querySelectorAll('#cams button').forEach((b) => b.addEventListener('click', () => pickCam(b.dataset.cam)));
function pickCam(name) {
  director.mode = name;
  document.querySelectorAll('#cams button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.cam === name)));
}
addEventListener('keydown', (ev) => {
  if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
  const i = Number(ev.key) - 1;
  if (i >= 0 && i < ACTS.length) act(ACTS[i][0], ACTS[i][2], buttons[i]);
  else if (ev.key === 'r' || ((ev.key === ' ' || ev.key === 'Enter') && !$('end').hidden && document.activeElement !== $('again'))) { ev.preventDefault(); restart(); }
  else if (ev.key === 'c') { const l = ['auto', 'chase', 'ship', 'onboard']; pickCam(l[(l.indexOf(director.mode) + 1) % 4]); }
});

// Dragging the rocket shoves it; dragging anything else turns the camera.
director.onShove = (dir, strength) => {
  if (sim.vehicle.wreck) return;
  const f = strength * SHOVE_MAX;
  sabotage(sim, 'shove', { f: [dir.x * f, dir.y * f, dir.z * f], h: director.grab.h });
  sim.log.at(-1).height = height();
  $('hint').classList.add('off');
};

// ---- Loop ----
let last = performance.now();
let slowFrames = 0;
const frozen = query.has('freeze');

function draw(dt) {
  clock += dt;
  const v = sim.vehicle;
  if (!v.wreck) model.update(v, sim.env);
  if (v.wreck && !bang) {
    bang = true;
    fire.explode(sim, model);
    model.group.visible = false;
    director.shake = 1.6;
  }
  fire.update(dt, sim, model);
  const d = sim.env.deck;
  ship.position.set(sim.env.ship.x, d.y, sim.env.ship.z);
  ship.rotation.set(-d.sz, 0, d.sx);

  const h = height();
  director.update(dt, sim, h);
  sky.position.copy(camera.position);
  sky.material.uniforms.uTime.value = clock;
  sea.position.set(camera.position.x, 0, camera.position.z);
  const su = sea.material.uniforms;
  su.uTime.value = clock;
  su.uSea.value = Math.max(sim.env.sea, sim.env.wind10 / 45);
  su.uShip.value.set(sim.env.ship.x, sim.env.ship.z, NOMINAL.deckLength / 2, NOMINAL.deckWidth / 2);
  su.uFire.value.set(fire.light.position.x, Math.max(4, fire.light.position.y), fire.light.position.z, fire.power + fire.flash * 6);
  const at = h < 260 ? ship.position : model.group.position;
  sun.target.position.copy(at);
  sun.position.copy(at).addScaledVector(SUN, 320);
  const px = renderer.domElement.height;
  const scale = px / (2 * Math.tan((camera.fov * Math.PI) / 360));
  fire.smoke.mat.uniforms.uScale.value = scale;
  fire.glow.mat.uniforms.uScale.value = scale;
  plan.update(sim, camera, renderer, clock, h);
  streaks.update(dt, sim, camera, renderer);
  composer.render(dt);
  hud(h);
}

function hud(h) {
  const v = sim.vehicle;
  $('t-height').textContent = v.wreck ? 0 : Math.max(0, Math.round(h));
  $('t-speed').textContent = v.wreck ? 0 : Math.round(Math.hypot(...v.v) * 3.6);
  const T = v.engines.reduce((a, e) => a + e.thrust, 0) / NOMINAL.thrustSL;
  $('t-thrust').style.transform = `scaleX(${v.wreck ? 0 : Math.min(1, T / 2)})`;
  $('t-fuel').style.transform = `scaleX(${v.wreck ? 0 : v.prop / v.p.propellant})`;
  const ev = sim.autopilot.events;
  if (ev.length > heard) {
    heard = ev.length;
    const el = $('say');
    el.textContent = ev.at(-1).text;
    el.classList.remove('new');
    void el.offsetWidth;
    el.classList.add('new');
  }
  if (clock > 3.4) $('intro').classList.add('off');
  if (clock > 14) $('hint').classList.add('off');
}

function frame(now) {
  requestAnimationFrame(frame);
  const real = Math.min(0.25, (now - last) / 1000);
  last = now;
  const dt = Math.min(0.05, real);
  if (!sim.outcome || clock - overAt < 40) sim.advance(dt);
  if (sim.outcome && overAt === null) overAt = clock;
  if (overAt !== null && clock - overAt > (sim.outcome.landed ? 0.2 : 1.7) && $('end').hidden) finish();
  draw(dt);
  // Lower the resolution if the machine cannot keep up
  slowFrames = real > 0.024 ? slowFrames + 1 : Math.max(0, slowFrames - 0.5);
  if (slowFrames > 45 && ratio > 0.8) { ratio *= 0.8; slowFrames = 0; resize(); }
}

restart(query.has('seed') ? Number(query.get('seed')) : undefined);
globalThis.hoverslam = { get sim() { return sim; }, act: (n) => act(n, false, buttons[ACTS.findIndex((a) => a[0] === n)]), draw, director, pickCam, restart, finish, renderer, get clock() { return clock; }, set clock(x) { clock = x; }, set over(x) { overAt = x; } };
if (!frozen) requestAnimationFrame((t) => { last = t; frame(t); });
