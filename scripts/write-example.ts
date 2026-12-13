// Writes the bundled example as a setup file: `npm run example`
import { writeFileSync } from 'node:fs';
import { exampleSetup } from '../src/examples/example';
import { serializeSetup } from '../src/model/serialize';

writeFileSync('src/examples/example.json', serializeSetup(exampleSetup));
console.log('wrote src/examples/example.json');
