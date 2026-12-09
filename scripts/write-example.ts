// Writes the bundled example as a setup file: `npm run example`
import { writeFileSync } from 'node:fs';
import { cooldown18 } from '../src/examples/cooldown18';
import { serializeSetup } from '../src/model/serialize';

writeFileSync('setups/cooldown-18.json', serializeSetup(cooldown18));
console.log('wrote setups/cooldown-18.json');
