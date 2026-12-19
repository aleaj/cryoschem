# Editing setups with an agent

A setup is one JSON file (`setups/*.json`). An agent with access to this folder (e.g. Claude Code started in the
project folder) can edit it directly; no connector is needed. The app shows the edits live.

## Workflow

1. In the app (Edge or Chrome), open the file with **Open…** or save the current setup with **Save as…** into
   `setups/`. The status bar shows `● live`: the app now watches that file.
2. Ask the agent for the change ("add a 20 dB attenuator at 4 K on In 2", "replace the HEMT on Out 1 by …").
3. The agent edits the JSON and runs `npm run check -- setups/<file>.json`.
4. Within a second the app loads the new file. Each change from disk is **one undo step** (Ctrl+Z undoes the agent's
   edit; Save then writes your version back). If you have unsaved changes in the app, nothing is overwritten: a banner
   asks whether to load the file or keep yours.

Live reload needs the File System Access API (Edge, Chrome). In Firefox/Safari, open the file again after an edit.

## Rules for the agent

- **Never invent part numbers, datasheet URLs or specifications.** Unknown or uncertain values go in `notes`, marked
  `[unverified]` (or `[sketch?]` for readings from a sketch).
- Keep everything not asked for unchanged: ids, positions, order of lines.
- After every edit run `npm run check -- <file>`; fix all errors (exit code 1). Warnings are listed, e.g. an element whose
  `stage` does not match where it is drawn, or overlapping elements.
- `npm run check -- <file> --write` rewrites the file in the app's canonical form (sorted keys, stable order), so
  `git diff` shows only real changes. `--tidy` also runs the **Tidy** layout (moves elements); use it only when asked or
  when placing many new elements.
- `npm run check -- --types [filter] [file]` lists the component types with their port ids, port sides and parameters.
  Use only type ids from this list (or the file's `customTypes`).

## File format (`cryoschem/setup@1`, defined in `src/model/types.ts`)

```jsonc
{
  "schema": "cryoschem/setup@1", "id": "example", "name": "Example setup",
  "stages": [ { "id": "RT", "label": "RT", "temperature": "300 K", "height": 110 }, … ],   // top to bottom; optional "temperatureK" (> 0) for the simulation
  "lines": [ { "id": "in1", "label": "In 1", "role": "input" }, … ],                       // input|output|drive|flux|pump|dc|other
  "components": [
    { "id": "in1-a4k", "type": "attenuator", "stage": "4K", "line": "in1",
      "position": { "x": 58, "y": 238 }, "params": { "attenuationDb": 20 } },
    { "id": "in1-amxc", "type": "attenuator", "part": "qmc-att", … }
  ],
  "connections": [
    { "id": "w-in1-a4k.2-in1-astill.1",
      "from": { "component": "in1-a4k", "port": "2" }, "to": { "component": "in1-astill", "port": "1" },
      "cable": { "part": "<cables[].id>", "lengthM": 0.3 } }                                // cable optional
  ],
  "parts": [ { "id": "kl-lpf-12", "type": "lowpass", "manufacturer": "K&L", "model": "12 GHz low-pass",
               "params": { "cutoffGHz": 12 } } ],                                          // catalogue entries
  "cables": [ { "id": "…", "name": "SS-SS 0.86 mm semi-rigid", … } ]
}
```

- **Element** (`components[]`): `id` unique; `type` a component type id; `stage` a stage id; `position` = top-left corner
  of the element's box in canvas px. Optional: `label`, `part` (a `parts[].id` of the same type), `line`, `params`
  (override the type's defaults), `serial`, `notes`, `tags`, `flip` (two-ports: mounted upside-down, signal flows up),
  `flipH`, `rotation` (90/180/270), `scale`, `portLabels`, `hiddenPorts`, `terminatedPorts`.
- **50 Ω termination on a port**: `"terminatedPorts": ["iso"]` on the element (RF port ids, sorted) puts a 50 Ω
  termination directly on the port; it is drawn as a small load at the port. Use it instead of a separate `termination`
  element plus wire when the load is screwed onto the port (e.g. a coupler's isolated port). A terminated port takes
  **no wire**: `npm run check` reports an error if a port is both terminated and wired, or if the port is not an RF port.
  It is a hardware change in the version compare; the simulation loads the port like a `termination` element. The
  standalone `termination` type is still there (e.g. a load at the end of a cable, or on a switch throw).
- **Wire** (`connections[]`): ends are `{component, port}` with a port id of that element's type. Two-ports have
  ports `1` (top) and `2` (bottom) and flow 1 → 2. One wire per port, none on a port listed in `terminatedPorts`.
  Directional coupler (`coupler`): main line `in` (bottom) → `out` (top); coupled line `iso` (left, upper, next to `out`) and
  `cpl` (left, lower, next to `in`).
- **Ids**: keep existing ids. New element ids: short and readable, e.g. `<line>-<what><stage>` (`in2-a4k`); new wire
  ids: `w-<from>.<port>-<to>.<port>`.
- **Stages and positions**: stage bands are stacked from y = 0 in the order of `stages`, each `height` px tall. An
  element belongs to the stage its box centre is in (most elements are 44 × 44 px). Elements of one line share the
  same `x`; to insert an element into a line, give it the line's `x` and a `y` inside the right stage band, clear of
  the other elements, and rewire: replace the wire A→B by A→new (port 1) and new (port 2)→B.
- Layout fields (`position`, `rotation`, `scale`, `flipH`, stage heights, tags) are not hardware changes in the
  app's version compare; types, parts, params, serials, terminated ports and wires are.
- Thermometers: `rfthermometer` is a heated 50 Ω load with a thermometer for noise-temperature calibration (one RF
  port `p`, top); `thermometer` is the resistance thermometer read out over DC wiring (pins `a`, `b` to breakout pins).

## Filling a unit or part from its attached PDF

When asked to fill in an element from its test report or datasheet (the app's **Read values…** does a simpler version
of this, from labelled text only):

1. Find the PDF: the element's `attachments[].file` (unit) or its part's `parts[].attachments[].file`. The path is relative
   to the datasheets folder (default `datasheets/`; the app's **More ▾ → Datasheets folder…** dialog, `CRYOSCHEM_DATASHEETS` or
   `cryoschem.config.json` may point elsewhere), e.g. `units/<unit-id>/report.pdf` or `parts/<part-id>/datasheet.pdf`.
   Read only the PDF you were pointed to.
2. Decide where each value belongs: a **test report of one unit** → that element (`serial`, `params`, `notes`); a
   **datasheet of the model** → the part (`manufacturer`, `model`, nominal `params`, `notes`). Never put a unit's serial
   number on a part.
3. **Serial number** (`serial`): only as printed next to a label such as "S/N", "Serial No.". **Model / manufacturer**:
   only when clearly labelled; if the element has no part, create one (`parts[]`, new id, same `type`) and set the
   element's `part`.
4. **Parameters**: only keys the type defines (`npm run check -- --types <type>` lists them with units). Convert units to
   the parameter's unit (e.g. MHz → GHz, mK → K); attenuation and coupling are positive numbers. Copy table values as
   printed. If the PDF gives a range, a minimum or a typical value, say which in `notes` (e.g. "gainDb: typ. value,
   p. 2"). A value **read off a plot** is approximate: put it in, and say so in `notes` with the page and figure, e.g.
   `noiseK ≈ 2 K [read from plot] (report.pdf p. 3, Fig. 2)`. A value the PDF does not give stays unset: never guess,
   never fill from "typical" values of similar devices.
5. Record the source in `notes`: file name and page for every value you set, and the temperature when the PDF states one
   for the value (e.g. `Gain 40 dB at 4 K (report.pdf, p. 2)`; a report with 300 K and 4 K columns: say which you took).
   Amplifier bias (HEMT `drainVoltageV`, `drainCurrentMA`, `gateVoltageV`) is the operating point of the measurement,
   never a value from a maximum-ratings table. Mark anything uncertain `[unverified]`.
6. S-parameters: see the next section (a Touchstone file, not `params`).
7. Run `npm run check -- <file>` and fix every error.

## S-parameters from datasheet PDFs

When asked to import S-parameters for a part from its attached PDFs (`datasheets/parts/<part-id>/*.pdf`):

0. The app's **Fill from PDF** (drop the PDF on the element) already reads curves of *vector* charts exactly (the plotted
   points, `src/model/pdfCharts.ts`) and proposes Touchstone files, noise data (`measured.noiseFile`, two columns
   GHz / K, see `src/sim/noiseData.ts`) and parameter values for the user to tick. Prefer that for charts; the steps
   below are for tables, image-only plots, or when the user asks you to do it by hand.

1. Look for S-parameter data in the PDF: numeric tables first, then plots.
2. Write a Touchstone v1 file (`.s2p`, `# GHz S DB R 50`, or `.s1p` / `.s3p` as appropriate) and put its text in the setup's
   `files` under a new key (e.g. `"parts/<part-id>/vendor.s2p"`); set the part's `touchstone` to that key. The key's
   extension gives the port count of a v1 file. A vendor Touchstone 2 file (first line `[Version] 2.0` / `2.1`) can be
   stored as it is under any name (e.g. `vendor.ts`): its `[Number of Ports]` gives the count. Port order: the
   part type's port order (two-ports: the type's `flow`, in → out). The simulation then uses it instead of the generic model
   (measured unit data, `Instance.measured`, still wins).
3. Header comments (`!` lines) must say where every number comes from: PDF file name, page, table or figure.
4. **Tables**: copy the values as printed. **Plots**: digitise the curves and mark the file **approximate**:
   `! digitised from <file>.pdf, p. N, Fig. M; estimated uncertainty ±x dB, ±y % in frequency`. Add `[digitised]` to the
   part's `notes`. Digitise only what is plotted (usually |S21|, |S11| in dB): use phase 0 and leave out nothing silently;
   if a parameter is not given (e.g. S12 of an isolator), say so in the header and put the generic model's value
   (docs/SIMULATION.md), marked `! assumed: generic`.
5. Never invent data points between or beyond what the PDF shows; the file's frequency range is the PDF's range
   (outside it the simulation holds the end values).
6. Run `npm run check -- <file>`.
