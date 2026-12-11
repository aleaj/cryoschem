/**
 * Built-in cable presets: the cables most used in our fridges, offered in every setup's cable list. Choosing one copies
 * it into `Setup.cables` (the setup stays self-contained). Loss data: the `catalog` row of sim/cables.ts
 * (COAX CO. cryogenic catalogue 2022, docs/SIMULATION.md). No values are made up: a preset without catalogue data says so.
 */
import type { CablePart } from '../model/types';

export const CABLE_PRESETS: readonly CablePart[] = [
  {
    id: 'ut085-ss-ss', name: 'UT-085 SS-SS', kind: 'coax', material: 'SS/SS', diameterMm: 2.19, catalog: 'SC-219/50-SS-SS',
    notes: 'Loss: COAX SC-219/50-SS-SS (2.19 mm = 0.085 in) catalogue values at 300 K and 4 K. Other makers of UT-085 SS-SS may differ [unverified for our cables].',
  },
  {
    id: 'ut085-nbti-nbti', name: 'UT-085 NbTi-NbTi', kind: 'coax', material: 'NbTi/NbTi', diameterMm: 2.19, catalog: 'SC-219/50-NbTi-NbTi',
    notes: 'Loss: COAX SC-219/50-NbTi-NbTi at 300 K; taken as lossless below 9 K (the catalogue gives only "< 0.3 dB" at 4 K).',
  },
  {
    id: 'ut085-al-al', name: 'UT-085 Al-Al', kind: 'coax', material: 'Al/Al', diameterMm: 2.19, catalog: 'lossless (assumed)',
    notes: 'Loss taken as 0 dB/m at all frequencies and temperatures (assumption; no data, not in the COAX table of docs/SIMULATION.md). Diameter assumed 2.19 mm [unverified].',
  },
];

/** The setup's copy of a preset (same id), if it has one. */
export const presetById = (id: string) => CABLE_PRESETS.find((c) => c.id === id);
