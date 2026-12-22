// Writes docs/NUMBERS.md from src/core/params.js and src/core/sensors.js, so the list can never disagree with the code.
import { writeFileSync } from 'node:fs';
import { SOURCES } from '../src/core/params.js';
import { SENSOR_SPEC } from '../src/core/sensors.js';

const SENSORS = {
  imuRate: ['Hz', 'Gyros and accelerometers: readings per second'],
  gpsRate: ['Hz', 'GPS: readings per second'],
  radarRate: ['Hz', 'Radar altimeter: readings per second'],
  gyroNoise: ['rad/s', 'Gyro noise per reading'],
  gyroBias: ['rad/s', 'Constant gyro error (about 10 degrees per hour)'],
  accelNoise: ['m/s²', 'Accelerometer noise per reading'],
  accelBias: ['m/s²', 'Constant accelerometer error'],
  attitudeError: ['rad', 'Error in the known attitude left over from earlier in the flight'],
  gpsPosNoise: ['m', 'GPS position noise'],
  gpsPosDrift: ['m', 'GPS position error that wanders slowly'],
  gpsVelNoise: ['m/s', 'GPS speed noise'],
  gpsLatency: ['s', 'How late a GPS reading arrives'],
  radarNoise: ['m', 'Radar noise'],
  radarScale: ['', 'Additional radar noise, as a share of the distance'],
  radarMax: ['m', 'Radar range'],
  gimbalNoise: ['rad', 'Error in the reported engine angle'],
  finNoise: ['rad', 'Error in the reported fin angle'],
  gaugeBias: ['', 'Constant tank gauge error, as a share of the reading'],
  gaugeNoise: ['', 'Tank gauge noise, as a share of the reading'],
  switchDelay: ['s', 'Time until a foot switch reports contact'],
  switchDead: ['', 'Chance that a foot switch does not work at all'],
};
const missing = Object.keys(SENSOR_SPEC).filter((k) => !SENSORS[k]);
if (missing.length) throw new Error(`No description for ${missing}`);

const rows = Object.entries(SOURCES);
const count = (s) => rows.filter(([, v]) => v.status === s).length;
const part = (title, s) => `## ${title}\n\n| Name | Value | What it is |${s === 'published' ? ' Source |' : ''}\n| --- | --- | --- |${s === 'published' ? ' --- |' : ''}\n${rows
  .filter(([, v]) => v.status === s)
  .map(([k, v]) => `| \`${k}\` | ${v.value} ${v.unit === '-' ? '' : v.unit} | ${v.note} |${s === 'published' ? ` ${v.source} |` : ''}`)
  .join('\n')}\n`;
writeFileSync(new URL('../docs/NUMBERS.md', import.meta.url), `# The numbers, and where they come from

Generated from \`src/core/params.js\` and \`src/core/sensors.js\` with \`npm run numbers\`. Do not edit by hand.

Rocket and deck: ${count('published')} published, ${count('derived')} derived, ${count('estimate')} estimated. The ${Object.keys(SENSOR_SPEC).length} sensor values are all estimated. The estimates are engineering guesses because the
real figures are not public. They are the first thing to replace if better data turns up.

${part('Published', 'published')}
${part('Derived from published numbers', 'derived')}
${part('Estimated', 'estimate')}
## Sensors (all estimated)

| Name | Value | What it is |
| --- | --- | --- |
${Object.entries(SENSOR_SPEC).map(([k, x]) => `| \`${k}\` | ${x} ${SENSORS[k][0]} | ${SENSORS[k][1]} |`).join('\n')}
`);
console.log('docs/NUMBERS.md', rows.length, 'numbers');
