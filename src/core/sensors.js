// What the rocket can measure. Everything the flight software knows passes through here,
// with the noise, bias, delay and dropouts of real instruments.
import { add, sub, scale, qMul, qFromRotVec, qRotate, qRotateInv, clamp } from './math.js';

export const SENSOR_SPEC = {
  imuRate: 200, // Hz, delivers velocity and angle increments
  gpsRate: 10,
  radarRate: 20,
  gyroNoise: 2e-4, // rad/s, per sample
  gyroBias: 5e-5, // rad/s (about 10 deg/h)
  accelNoise: 0.03, // m/s²
  accelBias: 0.015, // m/s²
  attitudeError: 0.0025, // rad, left over from earlier in the flight
  gpsPosNoise: 0.25, // m
  gpsPosDrift: 0.6, // m, slowly wandering part
  gpsVelNoise: 0.04, // m/s
  gpsLatency: 0.1, // s
  radarNoise: 0.12, // m
  radarScale: 0.002,
  radarMax: 2500, // m
  gimbalNoise: 0.0009, // rad (0.05 deg)
  finNoise: 0.0017, // rad (0.1 deg)
  gaugeBias: 0.015, // share of the tank reading
  gaugeNoise: 0.004,
  switchDelay: 0.03, // s until a foot switch reports contact
  switchDead: 0.03, // chance that a foot switch does not work at all
};

export class Sensors {
  constructor(p, rng, vehicle) {
    this.p = p;
    this.rng = rng;
    const s = SENSOR_SPEC;
    const g3 = (k) => [k * rng.gauss(), k * rng.gauss(), k * rng.gauss()];
    this.gyroBias = g3(s.gyroBias);
    this.accelBias = g3(s.accelBias);
    this.gpsDrift = g3(s.gpsPosDrift);
    this.gpsOk = true;
    this.radarOk = true;
    this.imuPoint = [0, p.imuHeight, 0];
    this.angle = [0, 0, 0];
    this.lastV = vehicle.pointVelocity(this.imuPoint);
    this.lastQ = [...vehicle.q];
    this.queue = [];
    this.tick = 0;
    this.gauge = 1 + s.gaugeBias * rng.gauss();
    this.switches = [0, 1, 2, 3].map(() => ({ ok: rng.uniform() > s.switchDead, time: 0 }));
  }

  // First estimate, handed over from the earlier part of the flight.
  initialState(vehicle) {
    const s = SENSOR_SPEC;
    const g = () => this.rng.gauss();
    return {
      r: add(vehicle.point(this.imuPoint), [g(), g(), g()]),
      v: add(vehicle.pointVelocity(this.imuPoint), scale([g(), g(), g()], 0.1)),
      q: qMul(qFromRotVec(scale([g(), g(), g()], s.attitudeError)), vehicle.q),
    };
  }

  // Runs with the physics so that angle increments are exact.
  accumulate(vehicle, dt) {
    for (let k = 0; k < 3; k++) this.angle[k] += vehicle.w[k] * dt;
  }

  // One IMU packet, plus GPS / radar whenever they are due.
  sample(vehicle, env, dt, t) {
    const s = SENSOR_SPEC;
    const { rng } = this;
    this.tick += 1;
    const n = this.tick;

    const v = vehicle.pointVelocity(this.imuPoint);
    const g = env.gravity(vehicle.r[1]);
    // An accelerometer feels everything except gravity.
    const dvWorld = sub(v, this.lastV);
    dvWorld[1] += g * dt;
    const mid = qRotateInv(vehicle.q, dvWorld);
    const mid0 = qRotateInv(this.lastQ, dvWorld);
    const dv = [0, 1, 2].map(
      (k) => 0.5 * (mid[k] + mid0[k]) + (this.accelBias[k] + s.accelNoise * rng.gauss()) * dt,
    );
    const dth = [0, 1, 2].map((k) => this.angle[k] + (this.gyroBias[k] + s.gyroNoise * rng.gauss()) * dt);
    this.angle = [0, 0, 0];
    this.lastV = v;
    this.lastQ = [...vehicle.q];

    // GPS: measured now, delivered a little later.
    const every = Math.round(s.imuRate / s.gpsRate);
    if (n % every === 0) {
      const k = Math.exp(-every / s.imuRate / 40);
      for (let i = 0; i < 3; i++) {
        this.gpsDrift[i] = this.gpsDrift[i] * k + s.gpsPosDrift * Math.sqrt(1 - k * k) * rng.gauss();
      }
      const ant = vehicle.point(this.imuPoint);
      this.queue.push({
        due: t + s.gpsLatency,
        t,
        r: ant.map((x, i) => x + this.gpsDrift[i] + s.gpsPosNoise * rng.gauss()),
        v: v.map((x) => x + s.gpsVelNoise * rng.gauss()),
      });
    }
    let gps = null;
    if (this.queue.length && this.queue[0].due <= t + 1e-9) {
      const m = this.queue.shift();
      if (this.gpsOk) gps = { r: m.r, v: m.v, age: t - m.t };
    }

    // Radar altimeter at the engine end, looking along the body.
    let radar = null;
    if (n % Math.round(s.imuRate / s.radarRate) === 0 && this.radarOk) {
      const from = vehicle.point([0, 0, 0]);
      const dir = qRotate(vehicle.q, [0, -1, 0]);
      if (dir[1] < -0.8 && from[1] > 0) {
        let range = from[1] / -dir[1];
        for (let k = 0; k < 3; k++) {
          const x = from[0] + dir[0] * range;
          const z = from[2] + dir[2] * range;
          range = (from[1] - env.surface(x, z)) / -dir[1];
        }
        if (range < s.radarMax) radar = range + (s.radarNoise + s.radarScale * range) * rng.gauss();
      }
    }

    return {
      t,
      dt,
      dv,
      dth,
      gps,
      radar,
      chamber: vehicle.engines.map((e) => clamp(e.c * e.health + 0.004 * rng.gauss(), 0, 1.2)),
      gimbal: vehicle.engines.map((e) => [e.gx + s.gimbalNoise * rng.gauss(), e.gz + s.gimbalNoise * rng.gauss()]),
      fins: vehicle.fins.map((f) => f.d + s.finNoise * rng.gauss()),
      propellant: Math.max(0, vehicle.prop * (this.gauge + s.gaugeNoise * rng.gauss())),
      legsLocked: vehicle.legDeploy >= 1,
      feet: vehicle.legs.map((l, i) => {
        const w = this.switches[i];
        w.time = l.contact ? w.time + dt : 0;
        return w.ok && w.time > s.switchDelay;
      }),
    };
  }
}
