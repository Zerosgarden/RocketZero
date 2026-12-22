// Air, sea and landing ship. The flight software never sees anything in here directly.
import { atmosphere, gravity } from './params.js';
import { clamp } from './math.js';
import { SITES } from './sites.js';

const TAU = Math.PI * 2;

export class Environment {
  constructor(p, rng, { wind = 5, windDir = 0, sea = 0.3, site = 'ship' } = {}) {
    this.site = SITES[site];
    this.p = p;
    this.rng = rng;
    this.t = 0;
    this.wind10 = wind; // mean wind speed 10 m above the sea, m/s
    this.windDir = windDir; // direction the wind blows towards, rad
    this.sea = sea; // sea state, 0 calm .. 1 rough
    this.seaGoal = sea; // swell builds up slowly
    this.turb = [0, 0, 0];
    this.gusts = []; // { t0, duration, speed, dir }
    this.gustNow = 0;
    this.phase = [rng.range(0, TAU), rng.range(0, TAU), rng.range(0, TAU), rng.range(0, TAU)];

    this.ship = { x: 0, z: 0, vx: 0, vz: 0, adrift: false, driftDir: rng.range(0, TAU) };
    this.deck = { y: this.site.height, vy: 0, sx: 0, sz: 0, wx: 0, wz: 0 };
    this.updateDeck();
  }

  // Discrete "1 - cosine" gust, the standard shape used in aircraft certification.
  gust(speed = 18, duration = 2.4, dir = this.windDir) {
    this.gusts.push({ t0: this.t, duration, speed, dir });
  }

  step(dt) {
    this.t += dt;
    this.gusts = this.gusts.filter((g) => this.t < g.t0 + g.duration);

    this.sea += clamp(this.seaGoal - this.sea, -0.05 * dt, 0.05 * dt);

    // Ship: normally holds its GPS position. Adrift, it goes with wind and current.
    const s = this.ship;
    if (s.adrift) {
      const drift = 2.2 + 0.03 * this.wind10;
      s.vx += ((Math.cos(s.driftDir) * drift - s.vx) / 3) * dt;
      s.vz += ((Math.sin(s.driftDir) * drift - s.vz) / 3) * dt;
    } else {
      const wantX = clamp(-0.25 * s.x, -1.2, 1.2);
      const wantZ = clamp(-0.25 * s.z, -1.2, 1.2);
      s.vx += clamp(wantX - s.vx, -0.25 * dt, 0.25 * dt);
      s.vz += clamp(wantZ - s.vz, -0.25 * dt, 0.25 * dt);
    }
    s.x += s.vx * dt;
    s.z += s.vz * dt;
    this.updateDeck();
  }

  // The deck heaves, rolls and pitches with the swell.
  updateDeck() {
    if (this.site.land) return;
    const { t, phase, sea } = this;
    const w1 = TAU / 9.5;
    const w2 = TAU / 7.1;
    const heave = 1.6 * sea;
    this.deck.y = this.site.height + heave * (0.7 * Math.sin(w1 * t + phase[0]) + 0.3 * Math.sin(w2 * t + phase[1]));
    this.deck.vy = heave * (0.7 * w1 * Math.cos(w1 * t + phase[0]) + 0.3 * w2 * Math.cos(w2 * t + phase[1]));
    this.deck.sx = 0.035 * sea * Math.sin((TAU / 11) * t + phase[2]);
    this.deck.sz = 0.055 * sea * Math.sin((TAU / 8.3) * t + phase[3]);
    this.deck.wx = 0.035 * sea * (TAU / 11) * Math.cos((TAU / 11) * t + phase[2]);
    this.deck.wz = 0.055 * sea * (TAU / 8.3) * Math.cos((TAU / 8.3) * t + phase[3]);
  }

  // Solid ground to stand on? On land that is everywhere.
  onDeck(x, z, margin = 0) {
    return this.site.land || (
      Math.abs(x - this.ship.x) < this.p.deckLength / 2 + margin &&
      Math.abs(z - this.ship.z) < this.p.deckWidth / 2 + margin
    );
  }

  // Height of whatever is below this point: deck or sea.
  surface(x, z) {
    if (!this.onDeck(x, z)) return 0;
    return this.deck.y + this.deck.sx * (x - this.ship.x) + this.deck.sz * (z - this.ship.z);
  }

  // How fast the deck is rising at this point: heave plus roll and pitch.
  surfaceVelocity(x, z) {
    if (!this.onDeck(x, z)) return 0;
    return this.deck.vy + this.deck.wx * (x - this.ship.x) + this.deck.wz * (z - this.ship.z);
  }

  updateTurbulence(h, speed, dt) {
    // First-order (Dryden-like) turbulence: stronger with wind, slower further up.
    const sigma = 0.11 * this.wind10 + 0.2;
    const length = clamp(h, 25, 300);
    const tau = length / Math.max(8, speed);
    const k = Math.exp(-dt / tau);
    const s = sigma * Math.sqrt(1 - k * k);
    this.turb[0] = this.turb[0] * k + s * this.rng.gauss();
    this.turb[1] = this.turb[1] * k + 0.5 * s * this.rng.gauss();
    this.turb[2] = this.turb[2] * k + s * this.rng.gauss();
  }

  windAt(h) {
    const u = this.wind10 * Math.pow(clamp(h, 2, 600) / 10, 0.11);
    let x = u * Math.cos(this.windDir) + this.turb[0];
    let z = u * Math.sin(this.windDir) + this.turb[2];
    this.gustNow = 0;
    for (const g of this.gusts) {
      const f = 0.5 * (1 - Math.cos((TAU * (this.t - g.t0)) / g.duration));
      this.gustNow = Math.max(this.gustNow, f * g.speed);
      x += f * g.speed * Math.cos(g.dir);
      z += f * g.speed * Math.sin(g.dir);
    }
    return [x, this.turb[1], z];
  }

  air(h) {
    return atmosphere(h);
  }

  gravity(h) {
    return gravity(h);
  }
}
