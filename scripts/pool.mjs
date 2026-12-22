// Runs flights on several cores. Jobs are plain objects: { seed, wind, sea, site, faults: [[time, name, options]], tune }
import { Worker, isMainThread, parentPort } from 'node:worker_threads';
import os from 'node:os';
import { TUNE } from '../src/flight/autopilot.js';
import { PLAN } from '../src/flight/planner.js';
import { Simulation } from '../src/core/sim.js';
import { sabotage } from '../src/core/faults.js';

export function fly({ seed, wind = 5, sea = 0.3, site = 'ship', faults = [], tune = null, limit = 60 }) {
  if (tune) {
    Object.assign(TUNE, tune.TUNE);
    Object.assign(PLAN, tune.PLAN);
  }
  const sim = new Simulation({ seed, wind, sea, site });
  const todo = [...faults].sort((a, b) => a[0] - b[0]);
  const o = sim.run(limit, (s) => {
    while (todo.length && s.t >= todo[0][0]) {
      const [, name, options] = todo.shift();
      sabotage(s, name, options);
    }
  });
  return { seed, wind, ...o, events: sim.autopilot.events.map((e) => e.id) };
}

export class Pool {
  // Leave two cores free so the computer stays usable.
  constructor(size = Math.max(2, os.cpus().length - 2)) {
    this.workers = Array.from({ length: size }, () => new Worker(new URL(import.meta.url)));
  }

  async run(jobs, chunk = 8) {
    const out = new Array(jobs.length);
    let next = 0;
    this.workers.forEach((w) => w.setMaxListeners(0));
    await Promise.all(this.workers.map(async (w) => {
      while (next < jobs.length) {
        const from = next;
        next += chunk;
        const part = jobs.slice(from, from + chunk);
        const res = await new Promise((ok, no) => {
          w.once('message', ok);
          w.once('error', no);
          w.postMessage(part);
        });
        res.forEach((r, i) => { out[from + i] = r; });
      }
    }));
    return out;
  }

  close() { this.workers.forEach((w) => w.terminate()); }
}

if (!isMainThread) parentPort.on('message', (jobs) => parentPort.postMessage(jobs.map(fly)));
