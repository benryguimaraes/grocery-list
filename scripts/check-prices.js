// Checks prices.json. With an older copy as the second argument, also checks the update rules.
//   node scripts/check-prices.js [new.json] [old.json]
import { readFileSync } from 'node:fs';
import { priceFileProblems, priceUpdateProblems } from '../js/logic.js';

const [file = 'prices.json', old] = process.argv.slice(2);
let problems;
try {
  const read = (f) => JSON.parse(readFileSync(f, 'utf8'));
  const data = read(file);
  problems = priceFileProblems(data);
  if (old && !problems.length) problems = priceUpdateProblems(read(old), data);
  if (!problems.length) console.log(`OK: ${data.items.length} prices, updated ${data.updated}`);
} catch (e) {
  problems = [`Can't read the file: ${e.message}`];
}
if (problems.length) {
  console.error(problems.join('\n'));
  process.exit(1);
}
