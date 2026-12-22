// The numbers of the rocket and its landing deck, with where they come from.
//   published : stated in a public source
//   derived   : calculated from published numbers
//   estimate  : no public number found; an engineering guess, and labelled as one
// docs/NUMBERS.md is generated from this file (npm run numbers).

const WIKI_MERLIN = 'https://en.wikipedia.org/wiki/SpaceX_Merlin';
const WIKI_FT = 'https://en.wikipedia.org/wiki/Falcon_9_Full_Thrust';

const published = (value, unit, source, note = '') => ({ value, unit, status: 'published', source, note });
const derived = (value, unit, note) => ({ value, unit, status: 'derived', source: '', note });
const estimate = (value, unit, note) => ({ value, unit, status: 'estimate', source: '', note });

export const SOURCES = {
  // Engine
  thrustSL: published(845e3, 'N', WIKI_MERLIN, 'Full thrust of one engine at sea level'),
  thrustVac: published(914e3, 'N', WIKI_MERLIN, 'Full thrust of the same engine in vacuum (announced figure)'),
  ispVac: published(311, 's', WIKI_MERLIN, 'Fuel efficiency in vacuum'),
  throttleMin: published(0.4, '-', WIKI_MERLIN, 'Deepest throttle. The stage table lists 57 % instead; at both values it cannot hover'),
  nozzleArea: derived(0.681, 'm²', '(vacuum - sea-level thrust) / air pressure. Gives a 0.93 m nozzle; the published size is 0.92 m'),
  gimbalMax: estimate(5, 'deg', 'How far an engine can swivel'),
  gimbalRate: estimate(20, 'deg/s', 'How fast it swivels'),
  gimbalOmega: estimate(28, 'rad/s', 'Actuator bandwidth'),
  ignitionDelay: estimate(0.6, 's', 'From the start command until thrust builds up'),
  thrustLag: estimate(0.3, 's', 'Time constant of thrust changes'),
  outerEngineOffset: estimate(1.25, 'm', 'Distance of the two outer landing engines from the centre'),

  // Stage
  dryMass: published(22200, 'kg', WIKI_FT, 'Empty mass of the first stage'),
  length: published(42.6, 'm', WIKI_FT, 'Height of the first stage'),
  diameter: published(3.7, 'm', WIKI_FT, 'Diameter'),
  propellant: estimate(4300, 'kg', 'Fuel left when our flight begins'),
  residual: estimate(120, 'kg', 'Fuel that never reaches the engines (sloshing, pipes)'),
  dryCg: estimate(15.7, 'm', 'Empty centre of gravity above the engine end (engines are heavy)'),
  dryInertia: estimate(4.6e6, 'kg m²', 'Resistance to tipping, from a simple three-part mass model'),
  rollInertia: estimate(9.0e4, 'kg m²', 'Resistance to rolling (thin shell)'),
  propellantCg: estimate(12, 'm', 'Where the leftover propellant sits'),

  // Aerodynamics (falling engines first)
  dragSub: estimate(0.95, '-', 'Drag coefficient well below the speed of sound'),
  dragTrans: estimate(1.35, '-', 'Drag coefficient near the speed of sound'),
  liftSlopeBase: estimate(2.0, '1/rad', 'Slender-body theory, acts near the engine end'),
  crossflowCd: estimate(0.6, '-', 'Drag of the tube when air hits it from the side (large cylinder, turbulent flow)'),
  plumeShield: estimate(0.6, '-', 'How much a running engine shields the base from the airflow'),

  // Grid fins
  finArea: estimate(2.0, 'm²', 'Frontal area of one grid fin'),
  finLiftSlope: estimate(3.0, '1/rad', 'Force per angle, per fin area'),
  finDrag: estimate(0.5, '-', 'Drag coefficient of one fin'),
  finMax: estimate(20, 'deg', 'Largest deflection'),
  finRate: estimate(45, 'deg/s', 'Actuator speed'),
  finHeight: estimate(39.5, 'm', 'Height of the fins above the engine end'),

  // Cold-gas thrusters
  rcsForce: estimate(1500, 'N', 'One nitrogen thruster, either on or off'),
  rcsGas: estimate(100, 'kg', 'Nitrogen on board. When it is gone, it is gone'),
  rcsHeight: estimate(40.5, 'm', 'Height of the thrusters above the engine end'),

  // Legs
  legSpan: estimate(18, 'm', 'Foot to foot (widely quoted as about 60 ft)'),
  legDrop: estimate(2.2, 'm', 'How far the feet reach below the engines'),
  legDeployTime: estimate(2.0, 's', 'Time to fold out and lock'),
  legStiffness: estimate(1.8e6, 'N/m', 'Per leg'),
  legDamping: estimate(3.5e5, 'N s/m', 'Per leg: the struts swallow a bounce instead of springing back'),
  legCrushForce: estimate(4.5e5, 'N', 'Per leg: above this the crush core folds for good. Chosen for storms, where the legs also carry the pull of the anchors'),
  legCrushStroke: estimate(0.8, 'm', 'Per leg: length of the crush core'),
  anchorHold: estimate(200e3, 'N', 'Per foot: a small charge shoots an anchor on a cable into the ground at touchdown. US Navy tests of such anchors: 45 to 225 kN, depending on the ground (https://apps.dtic.mil/sti/pdfs/ADA026202.pdf)'),
  anchorDelay: estimate(0.12, 's', 'From the trigger until the anchors hold'),
  anchorReach: estimate(2, 'm', 'How far a foot may still be off the ground when its anchor is fired'),
  winchSpeed: estimate(0.8, 'm/s', 'How fast the anchor cable is pulled in'),
  winchForce: estimate(40e3, 'N', 'How hard the winch pulls. Its brake then holds far more, up to the strength of the anchor'),

  // Ship and landing
  deckWidth: estimate(52, 'm', 'Width of the landing deck (widely quoted as 170 ft)'),
  deckLength: estimate(91, 'm', 'Length of the deck (300 ft barge)'),
  deckHeight: estimate(6.5, 'm', 'Deck above the waterline'),

  gimbalPivot: estimate(1.2, 'm', 'Height of the point the engines swivel around, above the bottom of the stage'),
  liftBaseHeight: estimate(3, 'm', 'Height at which the airflow pushes on the engine end'),
  legFriction: estimate(0.6, '-', 'Grip of the feet on the deck'),
  imuHeight: estimate(38, 'm', 'Where the gyros and accelerometers sit'),
  bendingLimit: estimate(450e3, 'Pa deg', 'How much sideways air load the tube may take: air pressure times angle to the airflow. The autopilot plans within it. The simulation does not break the tube beyond it'),
};

const v = (k) => SOURCES[k].value;
const D = Math.PI / 180;

export const G0 = 9.80665;

// Plain numbers for the code. "Nominal" vehicle: the flight software also knows these.
export const NOMINAL = Object.freeze({
  thrustVac: v('thrustVac'),
  thrustSL: v('thrustSL'),
  mdotMax: v('thrustVac') / (v('ispVac') * G0),
  nozzleArea: v('nozzleArea'),
  // Chamber-pressure fraction that gives 40 % thrust at sea level.
  chamberMin: (v('throttleMin') * v('thrustSL') + 101325 * v('nozzleArea')) / v('thrustVac'),
  gimbalMax: v('gimbalMax') * D,
  gimbalRate: v('gimbalRate') * D,
  gimbalOmega: v('gimbalOmega'),
  gimbalPivot: v('gimbalPivot'),
  ignitionDelay: v('ignitionDelay'),
  thrustLag: v('thrustLag'),
  engineX: [0, v('outerEngineOffset'), -v('outerEngineOffset')],

  dryMass: v('dryMass'),
  propellant: v('propellant'),
  length: v('length'),
  diameter: v('diameter'),
  area: (Math.PI * v('diameter') ** 2) / 4,
  dryCg: v('dryCg'),
  dryInertia: v('dryInertia'),
  rollInertia: v('rollInertia'),
  propellantCg: v('propellantCg'),

  dragSub: v('dragSub'),
  dragTrans: v('dragTrans'),
  liftSlopeBase: v('liftSlopeBase'),
  liftBaseHeight: v('liftBaseHeight'),
  crossflowCd: v('crossflowCd'),
  plumeShield: v('plumeShield'),

  finArea: v('finArea'),
  finLiftSlope: v('finLiftSlope'),
  finDrag: v('finDrag'),
  finMax: v('finMax') * D,
  finRate: v('finRate') * D,
  finHeight: v('finHeight'),
  finRadius: v('diameter') / 2 + 0.8,

  residual: v('residual'),
  rcsForce: v('rcsForce'),
  rcsGas: v('rcsGas'),
  rcsFlow: v('rcsForce') / (70 * G0), // kg/s per thruster, cold nitrogen
  rcsHeight: v('rcsHeight'),

  footRadius: v('legSpan') / 2,
  legDrop: v('legDrop'),
  legDeployTime: v('legDeployTime'),
  legStiffness: v('legStiffness'),
  legDamping: v('legDamping'),
  legCrushForce: v('legCrushForce'),
  legCrushStroke: v('legCrushStroke'),
  legFriction: v('legFriction'),
  anchorHold: v('anchorHold'),
  anchorDelay: v('anchorDelay'),
  anchorReach: v('anchorReach'),
  winchSpeed: v('winchSpeed'),
  winchForce: v('winchForce'),

  imuHeight: v('imuHeight'),

  deckWidth: v('deckWidth'),
  deckLength: v('deckLength'),
  deckHeight: v('deckHeight'),
});

// Mass, centre of gravity and inertia for a given amount of propellant.
export function massProperties(p, prop) {
  const m = p.dryMass + prop;
  const cg = (p.dryMass * p.dryCg + prop * p.propellantCg) / m;
  const it =
    p.dryInertia +
    p.dryMass * (cg - p.dryCg) ** 2 +
    prop * (cg - p.propellantCg) ** 2 +
    prop * 6; // the propellant's own spread
  return { m, cg, it, ir: p.rollInertia };
}

// Standard atmosphere (ISA) below 11 km.
export function atmosphere(h) {
  const y = Math.max(-100, Math.min(11000, h));
  const T = 288.15 - 0.0065 * y;
  const P = 101325 * Math.pow(T / 288.15, 5.25588);
  return { p: P, rho: P / (287.053 * T), a: Math.sqrt(1.4 * 287.053 * T) };
}

export const gravity = (h) => G0 * (6371000 / (6371000 + h)) ** 2;

export function dragCoefficient(p, mach) {
  const t = Math.min(1, Math.max(0, (mach - 0.65) / 0.4));
  return p.dragSub + (p.dragTrans - p.dragSub) * t * t * (3 - 2 * t);
}
