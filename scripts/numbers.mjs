// Writes docs/NUMBERS.md from src/core/params.js, so the list can never disagree with the code.
import { writeFileSync } from 'node:fs';
import { SOURCES } from '../src/core/params.js';

const rows = Object.entries(SOURCES);
const count = (s) => rows.filter(([, v]) => v.status === s).length;
const part = (title, s) => `## ${title}\n\n| Name | Value | What it is |${s === 'published' ? ' Source |' : ''}\n| --- | --- | --- |${s === 'published' ? ' --- |' : ''}\n${rows
  .filter(([, v]) => v.status === s)
  .map(([k, v]) => `| \`${k}\` | ${v.value} ${v.unit === '-' ? '' : v.unit} | ${v.note} |${s === 'published' ? ` ${v.source} |` : ''}`)
  .join('\n')}\n`;
writeFileSync(new URL('../docs/NUMBERS.md', import.meta.url), `# Every number, and where it comes from

Generated from \`src/core/params.js\` with \`npm run numbers\`. Do not edit by hand.

${count('published')} published, ${count('derived')} derived, ${count('estimate')} estimated. The estimates are engineering guesses because the
real figures are not public. They are the first thing to replace if better data turns up.

${part('Published', 'published')}
${part('Derived from published numbers', 'derived')}
${part('Estimated', 'estimate')}`);
console.log('docs/NUMBERS.md', rows.length, 'numbers');
