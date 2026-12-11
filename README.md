# <img src="docs/logo.svg" width="36" alt="" align="top"> CryoSchem

A drag-and-drop editor for **dilution-refrigerator wiring diagrams**: RF/microwave and DC lines from room temperature
through 50 K, 4 K, Still and CP to the mixing chamber. Each element can be generic ("20 dB attenuator"), a specific
catalogue part (with datasheet) or one physical unit (serial number, measured S-parameters). The diagram exports as a
lab wall sheet (A4/A3) or as a journal figure (SVG and vector PDF).

It runs locally in the browser; no account, no cloud. Status: **prototype** — see [docs/ROADMAP.md](docs/ROADMAP.md).

![Editor with the Cooldown 18 example: palette, stage bands, tagged lines and the inspector](docs/screenshots/editor.png)

**Why another tool?** We did not find an open-source tool that combines fridge-stage wiring diagrams, per-component
catalogue data and datasheets, and measured S-parameters. Qucs-S has Touchstone blocks but a circuit-style schematic with
no stages and no inventory; draw.io draws well and stores custom metadata but knows nothing about S-parameters.

## Contents
- [Features](#features)
- [Quick start](#quick-start)
- [Using the editor](#using-the-editor)
- [Export](#export)
- [Datasheets (PDF attachments)](#datasheets-pdf-attachments)
- [Setup files and version compare](#setup-files-and-version-compare)
- [Editing with an agent](#editing-with-an-agent)
- [Development](#development)
- [Licence](#licence)

## Features
- **Stages and lines**: temperature-stage bands (editable names, temperatures, heights), lines with roles (input,
  output, drive, DC). Infinite canvas, overview map, undo/redo.
- **Component library**: attenuators, filters, Eccosorb, isolators/circulators, HEMT and TWPA-type amplifiers,
  couplers, switches (SPnT), terminations, samples/devices with configurable port geometry (n-port, PCB 6-port,
  2×6, custom), sample coil, DC looms with thermal anchors and 24-pin breakouts, DC coils, thermometers for
  temperature calibration (sensor, calibration and readout as fields to fill in).
- **Room-temperature equipment**: VNA (2/4-port, REF in/out), Quantum Machines OPX+ and Octave (all documented ports,
  hide the unused ones), digitiser, DC current/voltage sources, R&S SGS100A, SRS delay generator, Rb clock, IQ and
  image-reject mixers, RT amplifier, variable attenuator.
- **Three levels of detail**: type ("HEMT") → catalogue part (model, datasheet, vendor Touchstone) → physical unit
  (serial, measured Touchstone, notes). Parameters resolve type default < part nominal < unit override.
- **Custom component types** with your own ports, parameters and SVG symbol; import/export as a component library.
- **Tidy layout** with an orthogonal wire router (wires go around elements in separate tracks; line order is kept).
- **Rotate, flip (vertically or horizontally) and scale** elements (drag a corner to scale).
- **Copy, cut, paste, duplicate** (Ctrl+C / X / V / D) elements with the wires between them, also between tabs and setups.
- **Tags** with colours (e.g. a person or an experiment), via right-click.
- **Cable colours by material** (Al, SS/SS, NbTi, CuNi, Cu, …) for cables set on wires.
- **PDF datasheets** by drag and drop onto an element, stored in a datasheets folder (never inside the setup file).
- **Export** to SVG and vector PDF: detailed lab sheet with legend, notes, parts table and title block, or a
  monochrome publication figure at an exact journal width. The lab sheet fills the page height. **Copy image** puts a
  PNG of the diagram on the clipboard.
- **Version compare**: highlight changes since a baseline or against a saved file. Moving elements is not a hardware
  change.
- **Save / Save as** to a file of your choice; the open file is **live**: changes made on disk, e.g. by an AI agent
  editing the JSON, appear in the diagram within a second ([Editing with an agent](#editing-with-an-agent)).
- **Simulation (experimental)**: S-parameters (|S21|, |S12|, |S11|, |S22|) between any two ports picked in the diagram,
  with generic models for every built-in type, cable loss from the COAX CO. cryogenic catalogue, 0.1 dB per connection,
  −20 dB return loss per port, wires without a length taken as 0 length (optional ripple band with random phases); measured or vendor Touchstone data replace
  the generic model. Also the **line temperature** (thermal photons, T_eff) at the end of an input line, per stage, and the **added noise**
  of an output chain (Friis, from the amplifiers' noise temperature or added photons). Plots can be zoomed and copied.
  All assumptions: [docs/SIMULATION.md](docs/SIMULATION.md).
- **`npm run check`** validates a setup file (types, ports, wires, stages) and lists the component types.
- **Double-click starters** for Windows, macOS and Linux (macOS/Linux not tested yet); needs Node.js, which can be
  installed without admin rights.

| Right-click: tags | Room-temperature instruments and DC looms |
|---|---|
| ![Right-click menu with tags](docs/screenshots/context-menu.png) | ![RT instruments, OPX+/Octave, VNA and DC looms above the fridge](docs/screenshots/rt-instruments.png) |

## Quick start
1. Install **Node.js LTS** once (https://nodejs.org/, version 22.12 or newer).
2. Get the code: `git clone <this repository>` (or download the ZIP from GitHub and unpack it).
3. Double-click the starter in the project folder:
   - Windows: `start-cryoschem.bat`
   - macOS: `start-cryoschem.command`
   - Linux: `start-cryoschem.sh`

   The first start runs `npm install` (needs internet) and builds the app; later starts take a few seconds. The browser
   opens at `http://127.0.0.1:PORT`; close the console window to stop.
4. Click **Example** in the toolbar to load the Cooldown 18 example, or start from **New**.

Notes:
- Without the starter: `npm install`, then `npm run serve` (options: `--port 5190`, `--no-open`, `--datasheets <folder>`).
- Node.js without admin rights: on Windows, download the **Windows .zip** (not the .msi installer) from nodejs.org,
  unpack it into a folder of your own (e.g. `%LOCALAPPDATA%\nodejs`) and add that folder to your user PATH (search
  "Edit environment variables for your account"). On macOS/Linux, [nvm](https://github.com/nvm-sh/nvm) installs Node.js
  into your home folder.
- On macOS/Linux the starters must be executable (`chmod +x start-cryoschem.*`) if a ZIP lost the permission.
- On Windows each start also (re)creates a `CryoSchem` shortcut with the logo icon next to the starter (a `.bat` file
  cannot carry its own icon). Double-click `create-desktop-shortcut.bat` to put one on the desktop.
- The app serves only on 127.0.0.1 (this computer).

## Using the editor
- **Add**: drag a component from the palette (left) onto a stage band. Search the palette by name.
- **Connect**: drag from one port (shown on hover) to another. Drag a wire end onto another port to re-wire it, or onto
  empty canvas to remove it. Delete/Backspace removes the selection.
- **Inspect**: click an element or wire; the right panel shows everything about it. For an element: label, part
  (＋ creates a catalogue part), serial, stage, line, flip, rotation, size, datasheets, parameters, port names,
  Touchstone files. For a wire: cable type, material and length.
- **Right-click** an element or wire: inspect, flip, rotate, tags, copy, cut, duplicate, delete. Right-click on empty
  canvas: paste here.
- **Keys**: Ctrl+Z / Ctrl+Shift+Z (or Ctrl+Y) undo/redo, Ctrl+S save, Ctrl+C / Ctrl+X / Ctrl+V copy, cut, paste,
  Ctrl+D duplicate, R / Shift+R rotate, H / V flip horizontally / vertically.
- **Copy and paste**: copies the selected elements and the wires between them (a wire to an element that is not copied
  is left out). Paste puts them at the mouse pointer; pasting again without moving the mouse steps 20 px down-right.
  A copy is a new physical unit: it gets a new id, and the serial number, measured S-parameters and the unit's own
  attachments are not copied (label, part, parameters, port names, notes, tags and line are). The clipboard holds the
  elements as JSON text, so you can paste into another tab or another setup; parts, cables, custom types and tags they
  use are added there if missing (an entry with the same id that already exists is kept as it is).
- **Flip**: right-click → Flip horizontally / vertically, or the checkboxes in the inspector. Both mirror the element in
  its own frame (before rotation). For two-ports, vertical flip means "mounted flipped" (signal flows upward) and counts
  as a hardware change; horizontal flip is layout only.
- **Tidy** arranges the drawing: straight lines, branches next to what they connect to, room for labels and wire
  bundles. It changes layout only (not a hardware change) and keeps the left-to-right order of the lines.
- **Tags**: right-click → Tags to assign a tag or create one with its colour. Tagged items are drawn in the tag colour.
  The Tags section of the setup panel renames, recolours, deletes and highlights a tag (others dimmed).
- **DC looms…** inserts twisted-pair looms (default 2 × 12 pairs): a connector at RT, a thermal anchor at each stage and
  a breakout at the base, with one port per pair so a device can be wired to a specific pair.
- **Devices / samples**: the Geometry select sets the ports (n-port on top, PCB 6-port, 2×6 left/right, or custom
  counts per side, up to 12 each); "sample coil" adds a coil above the sample.
- **Room temperature**: RT instruments and RT components go in the RT band; wire them to the top port of a line
  terminal. OPX+ channel counts and the number of Octave LO inputs are parameters; check them against your instrument
  (not verified against an official page).
- **Custom types**: "＋ New type" in the palette, or right-click a built-in → "Customise a copy…". Ports, parameters,
  signal flow, simulation fallback and the symbol (built-in or your own SVG, sanitised) are editable. Custom types
  are stored in the setup file, so it stays self-contained.

## Export
**Export…** renders the setup (not the screen) as SVG or vector PDF. The preview shows exactly what is written.

![Export dialog, detailed preset](docs/screenshots/export-dialog-detailed.png)

**Detailed (lab)** — wall sheet / lab notebook:
- A4 or A3. Auto picks A4 if the smallest text in the drawing stays at 8 pt or more, otherwise A3.
- The drawing is scaled to fit, with the smallest text (port names) at most 10 pt; the dialog warns if it would drop
  below 6 pt. Element labels are about 1.4× larger than port names. Legend and tables are at 8 pt.
- "Compact layout for export" (on by default) tidies a copy with spacing sized to the labels, so the text can be larger;
  your diagram is not changed.
- "Fill the page height" (on by default): when the page width sets the scale, the empty space below the drawing is
  used by widening the vertical gaps between elements. Symbols and text keep their size; elements that are aligned
  move together, so wires stay straight. The text size is set by the drawing's width (and the legend column beside
  it), so a wide setup, e.g. with long DC breakout rows, still gets small text; the dialog shows the size.
- Labels, values, part names, serials, cable type · length, tag and cable colours, numbered notes, legend with counts,
  parts table and title block (each can be switched off).

**Publication** — journal figure:
- Exact width: 86 / 178 mm (APS), 89 / 183 mm (Nature, default 183 mm), or custom. These were the published values at
  the time of writing; check the journal's current guidelines.
- Monochrome, 7 pt text and 0.5 pt lines at printed size, symbol size set in mm, values only (part names and
  instance labels optional), legend of the symbols used.

![Export dialog, publication preset](docs/screenshots/export-dialog-publication.png)

**Copy image** (toolbar) puts the diagram on the clipboard as a PNG, for pasting into slides, notes or chat. It
copies the publication figure with default options, at 200 dpi on a white background. **Copy image** in the Export
dialog copies the preset and options chosen there; an A3 sheet becomes about 3300 × 2340 px, and the long side is
capped at 6000 px. Like the files, the image is rendered from the setup, not taken from the screen. This needs a
browser that can write images to the clipboard (current Edge, Chrome, Firefox and Safari can; tested in Edge). The
browser may ask for permission the first time.

The exported files themselves: [detailed sheet (SVG)](docs/screenshots/export-detailed.svg) ·
[publication figure (SVG)](docs/screenshots/export-publication.svg).

The SVG is deterministic (same setup and options → same file), so figures can be kept in git. Its layers are groups
with ids (`stages`, `wires`, `components`, `labels`, `legend`, …) for editing in Inkscape or Illustrator.
**Font in the PDF**: the standard PDF fonts cannot show Ω, −, ≈ or µ, so the PDF embeds a subset of **Arimo Regular**
(npm `@expo-google-fonts/arimo`, © The Arimo Project Authors, [SIL Open Font License 1.1](https://openfontlicense.org)),
which is metric-compatible with Arial/Helvetica.

## Datasheets (PDF attachments)
Drop a PDF on an element (or use **Attach PDF…** in the inspector). The PDF is **not** stored in the setup file. It is
saved in the datasheets folder, and the setup keeps only `{file, name, bytes, sha256}` with the path relative to that
folder:
```
datasheets/
  parts/<part-id>/<file>.pdf    datasheet of a catalogue model (shared by all units of that part)
  units/<unit-id>/<file>.pdf    document of one physical unit (e.g. a calibration report)
```
- **Where the folder is**: `./datasheets` in the project by default. Change it with **Datasheets…** in the toolbar,
  e.g. a shared lab drive `\\server\lab\datasheets` or `D:\lab\datasheets`. The choice is saved in
  `cryoschem.config.json` (local, not in git; see `cryoschem.config.example.json`). The environment variable
  `CRYOSCHEM_DATASHEETS` or `npm run serve -- --datasheets <folder>` overrides it. Existing files are not moved when the
  folder changes.
- Because the setup stores relative paths, colleagues can keep the folder in a different place.
- File names are sanitised; a different file with an existing name gets a suffix (`name (2).pdf`); the same file
  dropped again is reused. Only real PDFs (`%PDF` header, up to 100 MB) are accepted.
- Removing an attachment only unlinks it (Undo works); the file stays in the folder.
- A missing file shows "file not found: parts/…" in the inspector; the setup still loads.
- The datasheets folder is not part of this repository (`.gitignore`). Share it separately, e.g. on a lab drive.
- Security: the file API accepts only local connections, only `parts/<id>/<file>.pdf` and `units/<id>/<file>.pdf` paths
  below the configured folder, and never overwrites or deletes files.

## Setup files and version compare
- A setup is one JSON file with sorted keys and stable ids, so it diffs cleanly in git. **Save as…** (Ctrl+Shift+S)
  asks for a name and folder; afterwards **Save** (Ctrl+S) writes back to that file, and so it does for a file loaded
  with **Open…**. The status bar shows the file name and whether there are unsaved changes. This needs Edge or Chrome;
  in Firefox/Safari Save as asks for a file name and the browser downloads the file. The current state is also
  autosaved in the browser and restored on reload (shared by all tabs
  of the same browser: the last write wins).
- Attached Touchstone (`.sNp`) files are currently embedded in the JSON; PDFs are not (see above).
- **Set baseline** highlights every change made afterwards; **Compare…** diffs against a saved setup file. Layout-only
  changes (moves, tidy, rotation, tags) are not counted as hardware changes.
- `setups/cooldown-18.json` is the example, transcribed from a lab-notebook sketch
  ([docs/cooldown-18-sketch.jpg](docs/cooldown-18-sketch.jpg)). Items marked `[sketch?]` are uncertain readings.

## Editing with an agent
Setup files can be edited by an AI agent (e.g. Claude Code started in this folder) while you watch the diagram change:

1. Open the setup with **Open…** (or **Save as…** into `setups/`). The status bar shows **● live**: the app checks the
   file every second and loads changes made on disk, each as one undo step.
2. Ask the agent for the change in plain words. It edits the JSON and checks it with `npm run check -- setups/<file>.json`.
3. If you have unsaved changes in the app when the file changes, nothing is overwritten: a banner asks whether to load the
   file or keep your version. A half-written or broken file is reported in the status bar and not loaded.

No connector (MCP) is needed. Live reload needs Edge or Chrome. The agent's instructions (file format, ids, positions,
rules such as never inventing part numbers) are in [docs/AGENT-EDITING.md](docs/AGENT-EDITING.md), and `CLAUDE.md`
points Claude Code to them.

`npm run check` is also useful on its own:
- `npm run check -- setups/x.json`: unknown types, parts, stages or lines, wires to ports that do not exist, duplicate
  ids (errors); wrong stage for the position, overlapping elements, two wires on one port (warnings).
- `--write` rewrites the file in canonical form; `--tidy` also runs the Tidy layout.
- `npm run check -- --types [filter]` lists component types with their port ids and parameters.

## Development
```
npm install
npm run dev          # http://localhost:5173 with hot reload (includes the datasheets store)
npm test             # vitest
npm run typecheck
npm run build        # dist/
npm run build:single # one self-contained HTML file (no datasheet attachments)
npm run serve        # build if stale, serve dist/ on 127.0.0.1 with the datasheets store
npm run example      # regenerate setups/cooldown-18.json
```
Stack: Vite, React 18, TypeScript, [@xyflow/react](https://reactflow.dev) v13, jsPDF + svg2pdf.js for the PDF.

Project layout:

| Path | Content |
|---|---|
| `src/model/` | Setup document (single source of truth), parameter resolution, serialisation, diff, tags, attachments |
| `src/library/` | Built-in component types, custom-type registry, component library import/export, DC loom templates |
| `src/layout/` | Node geometry, tidy layout, orthogonal wire router |
| `src/render/` | SVG/PDF export (pure functions of the setup), paper and journal presets |
| `src/symbols/` | SVG symbols (shared by canvas and export); sanitiser for user SVG |
| `src/sim/` | Complex math, Touchstone v1 parser, generic models, cable data, N-port solver, line temperature (see docs/SIMULATION.md) |
| `src/editor/` | React Flow canvas, palette, inspector, dialogs |
| `server/` | Local datasheets store (Vite plugin and plain Node) |
| `scripts/` | `serve`, `check` (setup validation for agents), Node version check, console banner |
| `docs/` | Roadmap, logo, screenshots, example sketch |

See [docs/ROADMAP.md](docs/ROADMAP.md) for planned work (S-parameter cascade along a path, more export options).

## Licence
Not chosen yet. Until a licence is added, all rights are reserved by the author.
