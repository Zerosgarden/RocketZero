// The real rocket: a rigid body with six degrees of freedom, driven only by forces that exist.
// Nothing here steers or helps. Commands go in, forces come out, motion follows.
import {
  DEG, clamp, add, sub, cross, norm, qMul, qNormalize, qFromRotVec, qRotate, qRotateInv,
} from './math.js';
import { massProperties, dragCoefficient } from './params.js';

const STRIPS = 6;

export const FIN_AZIMUTH = [0, 90, 180, 270].map((d) => d * DEG);
export const LEG_AZIMUTH = [45, 135, 225, 315].map((d) => d * DEG);

export class Vehicle {
  constructor(p, init) {
    this.p = p; // this particular rocket's numbers (slightly off nominal)
    this.r = [...init.r]; // centre of gravity, world
    this.v = [...init.v];
    this.q = [...init.q];
    this.w = [...(init.w || [0, 0, 0])]; // body rates
    this.prop = p.propellant;

    this.engines = p.engineX.map((x) => ({
      x,
      state: 'off', // off | starting | running | dead
      timer: 0,
      c: 0, // chamber pressure fraction
      health: 1, // 1 = full thrust available
      starts: 1, // igniter charges left
      gx: 0, gz: 0, gxRate: 0, gzRate: 0,
      stuck: false,
      thrust: 0,
    }));
    this.fins = [0, 1, 2, 3].map(() => ({ d: 0, stuck: false }));
    this.rcs = [0, 0, 0];
    this.gas = p.rcsGas;
    this.legs = LEG_AZIMUTH.map(() => ({ crush: 0, broken: false, contact: false, load: 0, anchor: null, firm: 0, held: false, spent: false, cable: 0 }));
    this.legDeploy = 0; // 0 folded .. 1 locked
    this.leak = 0; // kg/s, sabotage

    this.pull = null; // the player's hand: { f: [world N], h: height on the body }
    this.pushes = []; // external forces: { f:[world N], h: height on the body, until }
    this.t = 0;
    this.wreck = null; // set when the structure is lost
    this.firstContact = null;
    this.aero = { q: 0, mach: 0, alpha: 0 };
    this.mp = massProperties(p, this.prop);
  }

  // World position of a body point given in rocket coordinates (origin: engine end, on the axis).
  point(b) {
    return add(this.r, qRotate(this.q, [b[0], b[1] - this.mp.cg, b[2]]));
  }

  pointVelocity(b) {
    return add(this.v, qRotate(this.q, cross(this.w, [b[0], b[1] - this.mp.cg, b[2]])));
  }

  foot(i) {
    const p = this.p;
    const a = LEG_AZIMUTH[i];
    return [p.footRadius * Math.cos(a), -p.legDrop, p.footRadius * Math.sin(a)];
  }

  step(dt, cmd, env) {
    const p = this.p;
    this.t += dt;
    this.stepActuators(dt, cmd, env);
    // Burning fuel moves the centre of gravity inside the tube. The tube itself stays where it is.
    const before = this.mp.cg;
    this.mp = massProperties(p, this.prop);
    const { m, cg, it, ir } = this.mp;
    const shift = qRotate(this.q, [0, cg - before, 0]);
    this.r[0] += shift[0];
    this.r[1] += shift[1];
    this.r[2] += shift[2];

    const F = [0, 0, 0]; // body frame
    const M = [0, 0, 0]; // body frame, about the centre of gravity
    const push = (fx, fy, fz, bx, by, bz) => {
      const ry = by - cg;
      F[0] += fx; F[1] += fy; F[2] += fz;
      M[0] += ry * fz - bz * fy;
      M[1] += bz * fx - bx * fz;
      M[2] += bx * fy - ry * fx;
    };

    this.engineForces(push);
    this.aeroForces(push, env);

    if (this.gas > 0) {
      const arm = p.rcsHeight - cg;
      M[0] += this.rcs[0] * p.rcsForce * arm;
      M[2] += this.rcs[2] * p.rcsForce * arm;
      M[1] += this.rcs[1] * 2 * p.rcsForce * (p.diameter / 2);
      // The matching side force on the body
      F[2] += this.rcs[0] * p.rcsForce;
      F[0] -= this.rcs[2] * p.rcsForce;
    }

    this.pushes = this.pushes.filter((s) => s.until > this.t);
    for (const s of this.pushes) {
      const f = qRotateInv(this.q, s.f);
      push(f[0], f[1], f[2], 0, s.h, 0);
    }

    if (this.pull) {
      const f = qRotateInv(this.q, this.pull.f);
      push(f[0], f[1], f[2], 0, this.pull.h, 0);
    }

    this.contactForces(push, env, dt, cmd.anchor);

    const Fw = qRotate(this.q, F);
    const g = env.gravity(this.r[1]);
    this.v[0] += (Fw[0] / m) * dt;
    this.v[1] += (Fw[1] / m - g) * dt;
    this.v[2] += (Fw[2] / m) * dt;
    this.r[0] += this.v[0] * dt;
    this.r[1] += this.v[1] * dt;
    this.r[2] += this.v[2] * dt;

    // Euler's equations for a slender symmetric body, midpoint rule
    const w0 = [...this.w];
    const spin = (w) => [
      (M[0] + (ir - it) * w[1] * w[2]) / it,
      M[1] / ir,
      (M[2] + (it - ir) * w[0] * w[1]) / it,
    ];
    const k1 = spin(w0);
    const k2 = spin([w0[0] + k1[0] * dt * 0.5, w0[1] + k1[1] * dt * 0.5, w0[2] + k1[2] * dt * 0.5]);
    for (let i = 0; i < 3; i++) this.w[i] = w0[i] + k2[i] * dt;
    const turn = [0, 1, 2].map((i) => 0.5 * (w0[i] + this.w[i]) * dt);
    this.q = qNormalize(qMul(this.q, qFromRotVec(turn)));

    this.checkStructure(env);
  }

  stepActuators(dt, cmd, env) {
    const p = this.p;
    if (this.leak > 0) this.prop = Math.max(0, this.prop - this.leak * dt);

    this.engines.forEach((e, i) => {
      const c = cmd.engines[i];
      if (e.state === 'off' && c.on && e.starts > 0 && this.prop > p.residual) {
        e.state = 'starting';
        e.timer = p.ignitionDelay;
        e.starts -= 1;
      }
      if (e.state === 'starting') {
        e.timer -= dt;
        if (e.timer <= 0) e.state = 'running';
      }
      if (!c.on && (e.state === 'running' || e.state === 'starting')) e.state = 'off';
      const dry = this.prop <= p.residual;
      if (dry && e.state === 'running') e.state = 'dead';

      const target = e.state === 'running' ? clamp(c.throttle, p.chamberMin, 1) : 0;
      const tau = e.state === 'running' ? p.thrustLag : dry ? 0.02 : 0.12;
      e.c += (target - e.c) * (1 - Math.exp(-dt / tau));
      if (e.c < 1e-3 && target === 0) e.c = 0;
      this.prop = Math.max(0, this.prop - p.mdotMax * e.c * dt);

      const ambient = env.air(this.r[1]).p;
      const flow = Math.min(1, e.c / 0.25);
      e.thrust = Math.max(0, e.c * p.thrustVac - ambient * p.nozzleArea * flow) * e.health;

      if (!e.stuck) {
        for (const ax of ['gx', 'gz']) {
          const want = clamp(c[ax], -p.gimbalMax, p.gimbalMax);
          const rate = clamp((want - e[ax]) * p.gimbalOmega, -p.gimbalRate, p.gimbalRate);
          e[ax] += rate * dt;
        }
      }
    });

    this.fins.forEach((f, i) => {
      if (f.stuck) return;
      const want = clamp(cmd.fins[i], -p.finMax, p.finMax);
      f.d += clamp((want - f.d) * 18, -p.finRate, p.finRate) * dt;
    });

    // Cold gas valves are either open or shut, and every puff empties the bottle.
    for (let k = 0; k < 3; k++) {
      this.rcs[k] = this.gas > 0 && Math.abs(cmd.rcs[k]) > 0.5 ? Math.sign(cmd.rcs[k]) : 0;
      this.gas = Math.max(0, this.gas - Math.abs(this.rcs[k]) * (k === 1 ? 2 : 1) * p.rcsFlow * dt);
    }
    if (cmd.legs && this.legDeploy < 1) this.legDeploy = Math.min(1, this.legDeploy + dt / p.legDeployTime);
  }

  engineForces(push) {
    const p = this.p;
    for (const e of this.engines) {
      if (e.thrust <= 0) continue;
      // Swivelling the engine by gx / gz points the thrust towards +x / +z.
      const tx = Math.tan(e.gx + p.misalign[0]);
      const tz = Math.tan(e.gz + p.misalign[1]);
      const n = e.thrust / Math.sqrt(1 + tx * tx + tz * tz);
      push(tx * n, n, tz * n, e.x, p.gimbalPivot, 0);
    }
  }

  aeroForces(push, env) {
    const p = this.p;
    const { cg } = this.mp;
    const air = env.air(this.r[1]);
    const wind = env.windAt(this.r[1]);
    const u = qRotateInv(this.q, sub(this.v, wind)); // motion through the air, body frame
    const speed = norm(u);
    this.aero.speed = speed;
    this.aero.q = 0.5 * air.rho * speed * speed;
    this.aero.mach = speed / air.a;
    this.aero.alpha = speed > 5 ? Math.acos(clamp(Math.abs(u[1]) / speed, 0, 1)) : 0;
    if (speed < 0.01) return;
    const S = p.area;

    // Drag along the body. A running engine shields the blunt base from the airflow.
    const thrust = this.engines.reduce((a, e) => a + e.thrust, 0);
    const ct = this.aero.q > 1 ? thrust / (this.aero.q * S) : 10;
    const shield = u[1] < 0 ? 1 - p.plumeShield * Math.min(1, ct / 2) : 1;
    const legDrag = 1 + 0.35 * this.legDeploy;
    const cd = dragCoefficient(p, this.aero.mach) * p.dragScale * shield * legDrag;
    push(0, -0.5 * air.rho * speed * u[1] * S * cd, 0, 0, cg, 0);

    // Slender-body lift: acts near whichever end meets the air first.
    const lead = u[1] < 0 ? p.liftBaseHeight : p.length - 6;
    const kl = 0.5 * air.rho * Math.abs(u[1]) * S * p.liftSlopeBase * p.liftScale;
    push(-kl * u[0], 0, -kl * u[2], 0, lead, 0);

    // Side wind on the long tube, in strips so that turning is damped too.
    const strip = p.length / STRIPS;
    for (let i = 0; i < STRIPS; i++) {
      const y = strip * (i + 0.5);
      const ux = u[0] - this.w[2] * (y - cg);
      const uz = u[2] + this.w[0] * (y - cg);
      const n = Math.sqrt(ux * ux + uz * uz);
      const k = 0.5 * air.rho * p.crossflowCd * p.liftScale * p.diameter * strip * n;
      push(-k * ux, 0, -k * uz, 0, y, 0);
    }

    // Grid fins, each with its own local airflow. They lose bite near the speed of sound.
    const choke = 1 - 0.25 * Math.exp(-(((this.aero.mach - 0.95) / 0.18) ** 2));
    for (let i = 0; i < 4; i++) {
      const a = FIN_AZIMUTH[i];
      const ex = Math.cos(a);
      const ez = Math.sin(a);
      const bx = p.finRadius * ex;
      const by = p.finHeight;
      const bz = p.finRadius * ez;
      const ry = by - cg;
      const ux = u[0] + this.w[1] * bz - this.w[2] * ry;
      const uy = u[1] + this.w[2] * bx - this.w[0] * bz;
      const uz = u[2] + this.w[0] * ry - this.w[1] * bx;
      const ut = -ux * ez + uz * ex; // sideways motion of this fin
      const n2 = ux * ux + uy * uy + uz * uz;
      const alpha = Math.atan2(ut, Math.max(1, Math.abs(uy)));
      const eff = 0.45 * Math.tanh((this.fins[i].d - alpha) / 0.45); // stalls softly
      const q = 0.5 * air.rho * n2;
      const ft = q * p.finArea * p.finLiftSlope * p.finScale * choke * eff;
      const fy = -Math.sign(uy) * q * p.finArea * p.finDrag;
      push(-ez * ft, fy, ex * ft, bx, by, bz);
    }
  }

  contactForces(push, env, dt, armed) {
    const p = this.p;
    if (this.legDeploy < 1) return;
    const base = this.point([0, 0, 0]);
    if (base[1] > env.site.height + 25) return;
    for (let i = 0; i < 4; i++) {
      const leg = this.legs[i];
      leg.contact = false;
      leg.load = 0;
      if (leg.broken) continue;
      const fb = this.foot(i);
      const pos = this.point(fb);
      if (!env.onDeck(pos[0], pos[2])) { leg.anchor = null; continue; }
      const pen = env.surface(pos[0], pos[2]) - pos[1];
      const gap = pen - leg.crush; // above zero: the leg is being pressed; a crushed leg is shorter

      // Once the engines are off, every foot that comes within reach of the ground shoots its anchor, once.
      if (armed && !leg.spent && -gap < p.anchorReach) {
        leg.firm += dt;
        if (leg.firm > p.anchorDelay) {
          leg.spent = true;
          leg.held = true;
          leg.cable = Math.max(0, -gap);
        }
      }
      if (gap <= 0) {
        if (!leg.held) { leg.anchor = null; continue; }
        // In the air on its cable: the winch pulls it down, until the anchor rips out.
        const v0 = this.pointVelocity(fb);
        const rise = v0[1] - env.surfaceVelocity(pos[0], pos[2]);
        let pull = Math.max(0, p.legStiffness * (-gap - leg.cable) + 0.3 * p.legDamping * rise);
        const clutch = 0.9 * p.anchorHold;
        if (pull > clutch) {
          // The winch slips and lets out cable instead of tearing the anchor out
          pull = clutch;
          leg.cable = Math.max(leg.cable, -gap - clutch / p.legStiffness);
        } else if (pull < p.winchForce) leg.cable = Math.max(0, leg.cable - p.winchSpeed * dt);
        if (leg.cable > 1.5 * p.anchorReach) { leg.held = false; leg.anchor = null; continue; }
        const side = this.grip(leg, pos, v0, env, p.anchorHold);
        const f = qRotateInv(this.q, [side[0], -pull, side[1]]);
        push(f[0], f[1], f[2], fb[0], fb[1], fb[2]);
        leg.contact = -gap < 0.05;
        continue;
      }

      const vel = this.pointVelocity(fb);
      const vn = vel[1] - env.surfaceVelocity(pos[0], pos[2]);
      if (!this.firstContact) this.recordContact(env);
      let spring = p.legStiffness * gap;
      if (spring > p.legCrushForce) {
        leg.crush = pen - p.legCrushForce / p.legStiffness; // the crush core folds for good
        spring = p.legCrushForce;
      }
      const fn = clamp(spring - p.legDamping * vn, 0, p.legCrushForce * 1.25);
      if (leg.crush > p.legCrushStroke) {
        leg.broken = true;
        this.breakUp('legs', env);
        continue;
      }
      leg.contact = true;
      leg.load = fn;

      const [fx, fz] = this.grip(leg, pos, vel, env, p.legFriction * fn + (leg.held ? p.anchorHold : 0));
      const f = qRotateInv(this.q, [fx, fn, fz]);
      push(f[0], f[1], f[2], fb[0], fb[1], fb[2]);
    }
  }

  // Sideways hold: a grip point that slides once the limit is reached.
  grip(leg, pos, vel, env, limit) {
    const dx = pos[0] - env.ship.x;
    const dz = pos[2] - env.ship.z;
    if (!leg.anchor) leg.anchor = [dx, dz];
    let fx = -6e5 * (dx - leg.anchor[0]) - 6e4 * (vel[0] - env.ship.vx);
    let fz = -6e5 * (dz - leg.anchor[1]) - 6e4 * (vel[2] - env.ship.vz);
    const ff = Math.sqrt(fx * fx + fz * fz);
    if (ff > limit) {
      fx *= limit / ff;
      fz *= limit / ff;
      leg.anchor = [dx, dz];
    }
    return [fx, fz];
  }

  tilt() {
    return Math.acos(clamp(qRotate(this.q, [0, 1, 0])[1], -1, 1));
  }

  snapshot(env) {
    const base = this.point([0, -this.p.legDrop, 0]);
    const v = this.pointVelocity([0, 0, 0]);
    const dx = v[0] - env.ship.vx;
    const dz = v[2] - env.ship.vz;
    return {
      t: this.t,
      vertical: env.surfaceVelocity(base[0], base[2]) - v[1],
      sideways: Math.sqrt(dx * dx + dz * dz),
      tilt: this.tilt(),
      miss: Math.sqrt((base[0] - env.ship.x) ** 2 + (base[2] - env.ship.z) ** 2),
      onDeck: env.onDeck(base[0], base[2]),
      legs: this.legDeploy >= 1,
      propellant: this.prop,
    };
  }

  recordContact(env) {
    this.firstContact = this.snapshot(env);
  }

  breakUp(how, env) {
    if (this.wreck) return;
    this.wreck = { how, ...this.snapshot(env), contact: this.firstContact };
  }

  // The tube itself may never touch anything.
  checkStructure(env) {
    if (this.wreck) return;
    const p = this.p;
    const R = p.diameter / 2;
    const low = this.point([0, 0, 0])[1];
    const top = this.point([0, p.length, 0])[1];
    if (Math.min(low, top) > env.site.height + 6) return;
    for (const y of [0, p.length * 0.5, p.length]) {
      for (let k = 0; k < 4; k++) {
        const a = (k * Math.PI) / 2;
        const pt = this.point([R * Math.cos(a), y, R * Math.sin(a)]);
        if (env.onDeck(pt[0], pt[2])) {
          if (pt[1] < env.surface(pt[0], pt[2])) {
            this.breakUp(this.firstContact ? 'toppled' : 'deck', env);
            return;
          }
        } else if (pt[1] < 0) {
          this.breakUp(this.firstContact ? 'overboard' : 'sea', env);
          return;
        }
      }
    }
  }
}
