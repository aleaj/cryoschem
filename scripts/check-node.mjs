// Used by the start-cryoschem starters: exit 1 with a hint unless Node.js satisfies package.json "engines".
import { readFileSync } from 'node:fs';
const need = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).engines?.node ?? '';
const [maj, min] = process.versions.node.split('.').map(Number);
// engines is "^22.12.0 || ^24.0.0 || >=26.0.0" (Vitest's range, the strictest of the toolchain).
const ok = need.split('||').map((r) => r.trim()).some((r) => {
  const m = /^(\^|>=)(\d+)\.(\d+)/.exec(r);
  if (!m) return false;
  const [, op, M, N] = m; const M1 = Number(M), N1 = Number(N);
  return op === '^' ? maj === M1 && min >= N1 : maj > M1 || (maj === M1 && min >= N1);
});
if (!ok) {
  console.error(`Node.js ${process.versions.node} is too old for CryoSchem (needs ${need}).`);
  console.error('Install the current LTS from https://nodejs.org/ and run this again.');
  process.exit(1);
}
