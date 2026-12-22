// Turns the numbers of a flight into one honest sentence.
const DID = {
  gust: 'a gust', engineOut: 'a dead engine', engineWeak: 'weak thrust', gimbalStuck: 'a stuck nozzle', finStuck: 'a stuck fin',
  gpsOut: 'no GPS', leak: 'a fuel leak', radarOut: 'no radar', shipAdrift: 'a drifting ship', grab: 'your pulling',
};
const list = (xs) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);
const n1 = (x) => Math.abs(x).toFixed(1);

export function explain(sim, wind) {
  const o = sim.outcome;
  const used = [...new Set(sim.log.map((e) => e.name))].filter((k) => DID[k]).map((k) => DID[k]);
  const lost = sim.log.filter((e) => e.name === 'engineOut').length;
  if (lost > 1) used[used.indexOf(DID.engineOut)] = `${lost} dead engines`;
  const land = sim.env.site.land;
  const floor = land ? 'ground' : 'deck';
  if (wind >= 15) used.unshift(`${Math.round(wind)} m/s of wind`);
  if (o.landed) {
    const c = o.contact;
    const how = `Touched down at ${n1(c.vertical)} m/s, ${n1(c.miss)} m from the centre.`;
    return { title: used.length ? 'It still landed.' : 'Landed.', why: used.length ? `${how} Not even ${list(used)} stopped it.` : how };
  }
  const v = sim.vehicle;
  const c = o.contact;
  const out = v.engines.every((e) => e.starts === 0 && e.thrust === 0) && v.prop <= v.p.residual;
  const kill = sim.log.find((e) => e.name === 'engineOut');
  let why;
  if (out) why = `The tanks were empty before it reached the ${floor}.`;
  else if (lost === 3) why = 'All three landing engines were gone. Nothing left to brake with.';
  else if (kill && kill.height < 90 && wind < 20) why = `The engine died ${Math.max(1, Math.round(kill.height))} m above the ${floor}. It needs about 60 m to light the other two and stop.`;
  else if (o.how === 'legs') why = `It hit the ${floor} at ${n1((c || o).vertical)} m/s${(c || o).sideways > 3 ? `, sliding sideways at ${n1((c || o).sideways)}` : ''}. The legs folded.`;
  else if (o.how === 'toppled') why = `It touched down at ${n1((c || o).vertical)} m/s, but leaning and sliding too much. It fell over.`;
  else if (o.how === 'overboard') why = 'It reached the ship, but too close to the edge. One leg found nothing to stand on.';
  else if (o.how === 'deck') why = `It hit the ${floor} at ${n1(o.vertical)} m/s without its legs out.`;
  else why = `It missed the ship by ${Math.max(1, Math.round(o.miss - 26))} m.`;
  return { title: used.length ? 'You got it.' : 'It crashed.', why };
}
