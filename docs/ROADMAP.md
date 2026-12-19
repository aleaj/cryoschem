# Roadmap

Last reviewed 2026-12-09. Changes against the previous version, and the reasons for them, are listed at the end
under "Review notes".

## Done in the prototype (v0.1)
- Six temperature-stage bands; drag-and-drop from a component palette; stage assigned from drop height.
- Generic types → catalogue parts → physical units (serial number, measured data), with parameter inheritance.
- Connections between named ports; cable type and length on each connection.
- Inspector: identity, part/datasheet link, parameters, notes, port connection list.
- Touchstone v1 (.sNp) import, per unit (measured) and per part (vendor); |S_ij| plot, measured vs. vendor overlay;
  ideal-model fallback for attenuators, amplifiers and through elements.
- Undo/redo, autosave (browser storage), open/save deterministic JSON.
- Version compare: baseline snapshot or saved file. Added/changed elements are outlined; removed ones appear as dashed ghosts.

## v0.2 — editor basics (done 2026-12-09; checked in the browser on the example)
- **Deleting wires.** Delete/Backspace already removed a selected wire, but at the default zoom the wire's hit area
  is a few pixels wide and there was no visible control, so in practice wires could not be removed. Fix: hit area
  that keeps a constant on-screen width, a × button on the selected wire, a right-click menu, drag a wire end off its
  port to disconnect, and the Delete button at the top of the connection inspector.
- **Symbols redrawn** in one consistent style; wide symbols (switch, multi-port device) drawn at their real width
  instead of stretched. The circulator arrow was clockwise; with ports 1 = left, 2 = bottom, 3 = top and circulation
  1 → 2 → 3 it must be counter-clockwise on screen.
- **Tidy layout** button: equal column pitch, aligned rows per stage, straight wires where ports can be aligned,
  stage bands resized to fit. Layout only; it does not count as a hardware change in the diff. Single-port stubs
  (e.g. 50 Ω terminations on a coupler's isolated port) are placed beside their host, and no wire may pass through a
  component it is not attached to (checked against React Flow's own wire routes). the example: 40 of 41
  top-to-bottom wires straight after tidy (36 before); the remaining one joins two columns.
- **User-defined component types**: create / edit / duplicate a built-in, custom SVG symbol (sanitised), import and
  export as a JSON library (`cryoschem/components@1`; a setup file can also be imported as a library).
  Stored in `Setup.customTypes` so a setup file stays self-contained.
- **DC wiring**: types for RT connector, thermal anchor, DC filter and breakout; cable kind `twisted-pair` with a pair
  count; "insert DC looms" action (default 2 looms × 12 twisted pairs, one anchor per stage). Looms are drawn as a bus.
  Materials, connectors and pin-outs are left blank for the user to fill in.
- Canvas forced to light colour mode (React Flow v13 follows the OS theme and drew a dark pane behind light panels).

## v0.3 — ports, DC pairs, export (2026-12-09)
- **Wire ends touch the symbols.** React Flow ends an edge at the outer edge of the (invisible) 7 px port handle,
  3.5 units outside the node; the symbol leads end at the node border, so every port showed a gap. The wire edge now
  moves both ends back onto the border (`PORT_HANDLE_PX` in `editor/nodes.tsx`, shared with the CSS).
- **Port names per element** (`Instance.portLabels`, display only; connections keep the port ids). Edited in the
  "Ports" section of the inspector, drawn on the canvas and in the export (`portLabelLayout` in `layout/geometry.ts`).
  A name change counts as a change in the version diff.
- **Device geometries**: ports per side (`ports` = top, `portsBottom`, `portsLeft`, `portsRight`; ids `1…n`, `B*`,
  `L*`, `R*`), presets generic n-port / PCB 6-port (6 top) / 2×6 (6 left + 6 right) / custom. Node height is no
  longer fixed: `nodeHeight` = max(44, (max(left, right) + 1) × 12).
- **Port kinds** `rf` / `dc-bus` / `dc-pair`. The DC breakout has one pair port per twisted pair; the RT connector
  optionally too (`pairPorts`). Wire style follows the port kinds: loom → bus, single pair → thin DC line.
- **DC coil** type (flux bias / magnet; one pair port; L, R and purpose left blank).
- **Export** (P2, first version): SVG and vector PDF from the setup only (`src/render/`), presets "Detailed" (A4/A3,
  legend, parts and cable tables, notes, title block) and "Publication" (journal column width, 7 pt text, 0.5 pt
  lines, monochrome, legend). PDF via jsPDF + svg2pdf.js with an embedded Arimo subset (OFL), because the standard
  PDF fonts lack Ω, −, µ, ≈. jsPDF's unused optional dependencies are aliased to a stub (`vite.config.ts`).

## v0.4 — room-temperature equipment, category colours, UI (2026-12-09)
- **RT instruments** (VNA 2-/4-port, Quantum Machines OPX+ and Octave, digitiser card, DC current and voltage
  sources) and **RT components** (IQ mixer, image-reject mixer, RT amplifier, variable attenuator), in the RT band
  above the line terminals. The line terminal has a top port (`rt`) for the connection from the rack.
  Port layouts: Octave front/back panel from the QM documentation
  (https://docs.quantum-machines.co/1.2.4/docs/Hardware/octave/); the number of Octave external LO inputs and the
  OPX+ analog/digital channel counts could not be read from an official page and are count parameters
  (defaults 10 AO / 2 AI / 0 DO shown, to be checked against the front panel). DC sources have `dc-pair` outputs,
  so they wire to the RT connector's pair ports.
- Tidy: RT equipment stacked port-to-port above the line it feeds; an instrument feeding several lines is centred
  over them (OPX+ with the Octave directly below); the RT band grows to fit.
- Ideal-model fallback no longer simulates 0 dB for an amplifier or attenuator whose gain/attenuation is blank.

## v0.5 — datasheets, cable materials, bigger publication symbols (2026-12-09)
- **PDF attachments** (datasheets, manuals, calibration reports): drop a PDF on an element on the canvas, or
  "Attach PDF…" / drop on the list in the inspector. Decision: a datasheet describes the catalogue model, so the
  file goes to the element's `Part` when it has one (shared by every element of that part), else to the `Instance`;
  each entry has "→ part" / "→ unit" to move it (e.g. a calibration report of one unit). `Part.attachments` /
  `Instance.attachments` = `{file, name, bytes, sha256}`; the PDFs are files in a configurable `datasheets/` folder
  (`parts/<id>/…`, `units/<id>/…`, path relative to the folder; written by dev-server middleware, see README), not in the JSON.
  Older embedded `docs/…` data URLs are migrated on load. Files are checked by their `%PDF` header (not the name); others
  are rejected with a message. Attach / remove / move are one undo step each. Paperclip badge on the node.
  An instance attachment counts in the diff like notes (documentation), a part's does not (parts are not diffed).
- **Autosave in IndexedDB** (`editor/autosave.ts`, debounced 400 ms): a 3 MB PDF survives a reload. The old
  `localStorage` key `cryoschem:autosave` is read if IndexedDB has nothing, and removed after the first IndexedDB
  save; localStorage remains the fallback when IndexedDB is unavailable. Failures are shown in the status line,
  and a setup file above 20 MB is flagged there. All tabs of the app share one autosave (last write wins).
- **Cable colour by material**: `CablePart.material` (free text; suggestions NbTi/NbTi, NbTi, Al, SS/SS, CuNi,
  CuNi/CuNi, Ag-plated CuNi, BeCu, Cu, phosphor bronze, manganin, names only, no properties attached). Wires are
  drawn in the material's colour: built-in defaults (`model/materials.ts`, a display convention of this app, not a
  standard) overridden per setup in `Setup.materials` (`{name, color}`, sorted, omitted when empty). Names match
  case- and space-insensitively. Bus/pair wires keep their shape. The colour is presentation (not in the diff);
  changing a cable type's material marks its connections as changed. Export option "Cable colours" (Detailed on,
  Publication off) with a legend entry per material.
- **Publication export**: default width Nature double column (183 mm) and a "Symbol size" option (default 5.5 mm
  box height). The compact tidy adapts the spacing to it; symbols are drawn smaller only if the drawing does not
  fit the width otherwise (reported). the example at 183 mm: symbols 4.4 → 5.5 mm, height 100 → 117 mm, 7 pt, no
  overlaps. RT fixture at 183 mm: 4.4 → 5.5 mm, 129 → 160 mm, no label overlaps (32 port names still left out, was
  35). At 89 mm nothing changes (the example 1.2 mm, RT fixture 1.0 mm symbols; see P2 open items).

## v0.6 — DC pins, sample coil, RT reference instruments (2026-12-09)
- **One port per DC wire**: new port kind `dc-pin`. Breakout (`dcbreakout`): pins `pin1…pin2N` (labels 1…2N,
  N = `pairs`, default 12 → 24 pins), pair k = pins 2k − 1, 2k, drawn as framed pairs (pins 8 apart, pairs 24 apart).
  DC sources: `out{n}p` / `out{n}n` (+ / −) per channel; DC coil: `a`, `b`; RT connector with "one port per wire":
  pins on top. Pin wires are drawn thin like pair wires (`wireStyle` kind `pair`). `dc-pair` remains for custom types.
- **Old files** (pair ports `p1…pN`, coil `pair`, source `out{n}`) are migrated on load (`model/migrate.ts`, called
  by `parseSetup`): a wire between two old pair ports becomes two pin wires (the second gets id `<id>-2`); a wire
  from an old pair port to a port that still exists (custom `dc-pair` port) goes to the first pin, with a note in
  `cable.notes`. Decision: migrate rather than keep legacy pair ports, so there is one way to wire DC.
- **DC-loom template**: the RT end is a breakout box mounted flipped (loom at the bottom, pins on top) instead of the
  RT connector; `dcconnector` stays available.
- **Sample coil**: device parameter `coil` adds terminals `coil1` (L+, left) and `coil2` (L−, right) and draws a
  solenoid across the chip. New coil drawing (DC coil and device): a helix seen from the side, back strands faint.
- **Hidden ports** (`Instance.hiddenPorts`, display only, not in the diff): unused ports are not drawn and the side
  is re-spaced; a wired port is always drawn. Inspector: a "Shown" checkbox per port, "Hide unwired", "Show all".
- **RT instruments**: OPX+ and Octave now carry every connector named in the QM documentation by default (see the
  type descriptions for sources and what is unverified); VNAs get REF in / REF out (top); new R&S SGS100A (ports as
  given by the user), digital delay generator (SRS DG645 connectors from its manual), Rb frequency standard
  (10 MHz outputs, count parameter, no model assumed). Reference ports are on top (rear panel).

## P1 — checks and tests
- **Setup checks** (done in v1.2, `model/checks.ts`) ("electrical rule check"), shown as a list in the setup inspector with links to the elements:
  unconnected ports on RF elements; RF port with more than one wire; wire to a port that no longer exists (happens
  when the throw count of a switch or the port count of a device is reduced); line without an RT terminal;
  element whose stored stage disagrees with its position; two-port mounted against the line direction (input line
  with `flip`, output line without); custom type referenced but not defined.
- **UI smoke tests** (Playwright, against `npm run dev`): add/connect/delete element and wire, undo/redo, open/save
  round-trip, tidy. The v0.1 wire-deletion problem would have been caught by such a test.
- ~~Storage~~: done in v0.5 (IndexedDB autosave).
- Validate files on open (shape, references, unknown types) with readable errors instead of failing later.

## P2 — publication-quality export (SVG/PDF)
Moved ahead of simulation: replacing the notebook sketch is the first use of the tool.
First version done (see v0.3): renderer `src/render/exportSvg.tsx` (Setup → SVG string, symbols through
`react-dom/server`), stage bands with labels, legend, parts and cable tables, PDF in the browser.
- **Orthogonal wire router** (`src/layout/route.ts`), shared by canvas and export, replacing React Flow's per-edge
  smoothstep paths, which ignored other wires and elements (parallel wires drawn on one track, wires behind
  elements). Approach after Wybrow, Marriott & Stuckey, "Orthogonal connector routing", Graph Drawing 2009
  (libavoid): obstacle-aware sparse grid, A* with bend/crossing penalties, then nudging of shared channels into
  separate tracks. Aligned facing ports stay one straight segment. the example: ≈ 2 ms, no wire through an element,
  no shared tracks. While a node is dragged its wires fall back to smoothstep and are re-routed on drop.

- **Tidy layout reworked** for print (`src/layout/tidy.ts`): rows from the port sides of each wire; elements off
  the lines hang port-to-port under their host or sit at the barycentre of what they connect to (e.g. a 12-port chip
  under the two switches that feed it); several outputs of one element into the same row are ordered like its ports;
  terminations go beside their host in the column spacing; unconnected elements are parked at the right edge of
  their stage; room per element for its label, port names and line name; channel height for the wire bundles.
  Presets `TIDY_DEFAULTS` (editor) and `TIDY_COMPACT` (export). The line columns keep their order (user's
  decision, 2026-12-09). Crossings after tidy: the example 3 → 2; the example + 12-port chip fed by both SP6T switches
  72 → 3, overlapping tracks 35 → 0. An option `reorderLines` (off) swaps neighbouring lines while that reduces
  crossings: the example → 0 by moving Drive 2 next to Out 1. Moving one line to any position instead was tried: no
  fewer crossings on these setups, 4–6× slower.

Still open:
- Crossings are not minimised globally: wires are routed one at a time and nudging only reorders within a channel.
  The 3 remaining crossings in the 12-port case come from the switch port order (SW2 port 5 feeds the coupler on
  the right, port 6 the chip on the left).
- The remaining 2 crossings in the example come from keeping the line order (Drive 2 joins a coupler two columns away).
- Labels on alternating sides of neighbouring columns (would help the 86 mm figure).
- 86 mm single-column figure of an 8-line setup: does not fit at 7 pt yet (text wraps, symbols ≈ 1 mm).
- DC pin-out tables (needs the pin-out data, see Later).
- PDF from a CLI script (same renderer, Node), for figures built in a repository.
- Done when: the example exports to a one-page PDF that is at least as readable as the sketch.

## P3 — line budget (no Touchstone data needed)
The quantities most often needed for a cQED setup can be computed from the parameters already in the model, before
full S-parameter simulation:
- Attenuation/gain per line and per stage (sum of dB values, cable loss from `CablePart.lossDbPerMAt` × length).
- **Input/drive lines**: thermal photon number at the device, propagated stage by stage through matched attenuators,
  n_out = n_in / A + (1 − 1/A) · n_BE(T_stage, f), with A the linear power attenuation and n_BE the Bose–Einstein
  occupation (see e.g. Krinner et al., EPJ Quantum Technol. 6, 2 (2019)).
- **Output lines**: system noise temperature by the Friis formula, with passive loss L at physical temperature T
  contributing T_e = (L − 1) T, and the HEMT noise temperature from its parameters.
- Requires a numeric stage temperature: add `Stage.temperatureK` (the existing free-text `temperature` stays as label).
- Output: a table per line and a level diagram per stage. Elements without the needed numbers are listed, not guessed.

## P4 — S-parameter chain simulation
First version done (December 2026, experimental): N-port solver between two picked ports, generic models, cable
catalogue, ripple band, line temperature; see docs/SIMULATION.md. Done since: added noise (Friis),
Touchstone 2.0 and editing `Stage.temperatureK` (v1.2). Still open: the scikit-rf cross-check, a per-element temperature
override, marking out-of-band regions in the plot.
- Path extraction: the user selects two ports, or a whole line, and the app finds the path through the graph.
  Two-ports follow `flow` and `flip`. A circulator or coupler on the path contributes the relevant 2×2 sub-matrix
  (e.g. 1→2 of a circulator), with the other ports terminated in Z0. A switch uses the selected throw,
  which needs a `state` field on the instance.
- Use a common frequency grid: the intersection of the data ranges, with interpolation via `sim/network.ts#sAt`.
  Elements with no data use their ideal model, and the result is flagged as partly modelled.
- Cascade with `cascade2`. For networks that are not chains (couplers, circulators), move to general
  N-port connection (sub-network growth, or Redheffer star products).
- Include cable loss: `CablePart.lossDbPerMAt` × length, scaled ∝ √f as a first model, or a Touchstone file per cable type.
- ~~Touchstone 2.0~~: done in v1.2 (`sim/touchstone.ts`).
- Possible Python counterpart (scikit-rf) for cross-checks; read the same setup JSON.

## P5 — versioning
- Keep setups in a git repository, one file per cooldown. The JSON is already deterministic.
- (Done in v1.2: `npm run diff`, `model/diffText.ts`.) `npm run diff a.json b.json` CLI first: a readable text diff grouped by line ("Out 3: Eccosorb removed,
  isolator replaced"), usable in pull-request comments.
- (Done in v1.2.) The same changelog view in the app (setup inspector, while comparing), for any two files.
- (Done in v1.2.) Diff of custom type definitions and parts.

## P6 — local server, shared library and inventory (needs a decision with the lab)
Since the app is meant to run locally, a small local Node server (`npm run serve`) would solve several open items
at once: open/save setups directly in a repository folder, store Touchstone files as files (`data/sparams/…`)
instead of embedding them, list git revisions for compare, and read a shared library.
The alternative, the File System Access API, works without a server but only in Chromium browsers.
- Shared lab library (`library/components.json` in the `cryoschem/components@1` format, plus parts and cables)
  referenced by all setups. Each setup keeps an embedded copy of what it uses, so old setups still open.
- Per-unit history: which cooldowns a serial number was installed in, and all its measurements.
- Possible export to the `cryowire` spec format (https://cryowire.github.io/spec/), if that project fits.
  Its licence and tooling have not been checked yet.

## v1.1 (released 2026-12-15)
Installers for Windows, macOS and Linux; symmetric directional coupler; heated load with thermometer; 50 Ω termination
directly on a port; Touchstone files by drag and drop; Fill from PDF (review dialog); wires never overlap. Details in
CHANGELOG.md.

## v1.2 (in progress, December 2026)
Details in CHANGELOG.md.
- **Dark mode** (done): light / dark / as the system, per browser (`editor/theme.ts`; `index.html` applies it before the
  first paint). Colours are CSS variables with a dark set under `:root[data-theme='dark']`; React Flow gets
  `forceColorMode` from the theme. Category and material colours are lightened on dark (`color-mix`: 72 % colour, 28 % white, same
  hue); WCAG contrast of the mixed palette on the dark canvas ≥ 4.5. Plots use `editor/plotColors.ts`; copied plots are
  recoloured to light. Exports never use the theme. Landing page: `prefers-color-scheme` only.
- **Setup checks** (P1, done): `model/checks.ts`, in the setup inspector and the status bar.
- **Touchstone 2.0** (P4, done) and **component type from a Touchstone file** (from "Later", done).
- **`npm run diff`** and definitions in the diff (P5, done).
- **Find** (Ctrl+F), **keyboard shortcuts** list, **compact view** for phones (first step of the phone/tablet item),
  **click to add** from the palette (also Enter in the palette search).
- Fill from PDF: HEMT bias values, measurement temperature on text values, couplers from charts (switches: not
  representable as one file, see docs/SIMULATION.md).
- Not yet checked in a browser by a person: dark mode in every dialog, the compact view on a real phone.

## Later
- DC wiring details: pin-out per loom (pair → connector pins → device pad), per-pair resistance log at RT and at base,
  different cable material per segment (e.g. one material above 4 K, a superconducting one below) as separate cable parts.
- Passive heat load per stage for coax and DC wiring. Needs sourced thermal-conductivity integrals for each material;
  values must come from a cited source, not defaults.
- Phone and iPad version. On a phone-sized screen today, the palette and inspector take the full width, leaving no room
  for the canvas. Adding parts relies on HTML5 drag-and-drop, which mobile browsers generally do not support for this.
  First step done in v1.2: a compact view for small touch screens (`editor/compact.ts`: open a setup, pan/zoom, tap an
  element to see and edit its details in a bottom sheet; no palette, no moving, wiring or deleting). Click to add from
  the palette exists on desktop (v1.2). Then touch editing for tablets: the palette in the compact view (with click to
  add), larger port handles, moving elements by touch. The landing page already works on phones (checked in phone emulation, 2026-12-14).

## Known limitations / to check
- Unnamed ports are labelled with their id only on elements with more than three ports. Long port names are
  shortened on the canvas (a 44-wide chip fits about 8 characters); on custom devices with ports on top and on the
  sides, the L1/R1 names can touch the top pads.
- Autosave is shared by all browser tabs of the app: with two tabs open, the last edit in either tab wins (since v1.2 a
  notice says so when a second tab is open).
- Custom SVG symbols: export line widths are not scaled for them (`strokeScale` applies to built-in symbols only).
- Bundle: the single-file build is ≈ 1.6 MB, of which ≈ 0.4 MB is the embedded PDF font.
- Reducing the throws of a switch or the ports of a device leaves wires to ports that no longer exist. They are now
  listed (with delete buttons) in the inspector and not drawn; the setup checks (v1.2) flag them too.
- Custom SVG symbols are sanitised with the browser's DOMParser. A server-side renderer (P2) has no DOMParser and
  currently draws them as "?"; the exporter should run in the browser or bring its own parser.
- Text inside a custom symbol is mirrored when the element is flipped (flip mirrors top↔bottom).
- (Fixed 2026-12-09) "Fit view" included the full width of the stage bands. The bands are now a screen-space
  layer (editor/StageBands.tsx): unbounded left, right and below MXC; Fit view fits the elements only.
- Category colours (Setup.categories, model/categories.ts) are per setup and travel with component libraries; a
  colour whose user category no longer has any type stays in the file (not exported to libraries; no UI yet to
  remove it, since the empty group is hidden in the palette).
- (Fixed in v1.2) Each segment of a DC loom repeated the cable name; labels are now drawn once per run of one cable
  (`model/cableRuns.ts`).
- Tidy layout: a stub on a right-hand side port is placed beyond the host's label, so its wire crosses that label.
- 86 mm figure: 8 lines of the example give 6.6 pt text (not 7 pt) and ≈ 1 mm symbols; the dialog warns. With DC
  looms, lines 10 units apart nearly merge at the smallest scale.
- (Done in v1.1) Licence: MIT (`LICENSE`).

## Review notes (2026-12-09)
Changes to the previous roadmap and why:
1. **Priorities added.** The three "Next" sections had no order. Proposed order: editor basics → checks and tests →
   export → line budget → full simulation → versioning → local server/library.
2. **Export before simulation**, because the immediate use is replacing the notebook sketch.
3. **Line budget split out of the simulation.** Attenuation per stage, thermal photon number and output-line noise
   temperature need only parameters already in the model and are the numbers most often asked for. Full S-parameter
   cascade stays as P4. Both need `Stage.temperatureK`.
4. **Setup checks and UI tests added** (missing before). The wire-deletion problem in v0.1 was an interaction
   problem that model tests cannot catch.
5. **Storage limit** of the browser autosave added; failures were silently ignored.
6. **"Must not depend on the DOM … reuse SymbolGlyph"** clarified: `SymbolGlyph` is a React component, which is
   compatible with a DOM-free renderer through `react-dom/server`.
7. **Shared inventory** now covers three kinds of data (custom types, parts, cables); one library format is proposed,
   and a local server is proposed as the way to reach repository files, since the app is meant to run locally.
8. **DC wiring** and heat load added as new topics, with the constraint that material data must be sourced.
9. Known limitations: Touchstone 2.0 moved into P4; orphaned wires added.
