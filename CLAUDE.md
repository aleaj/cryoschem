# CryoSchem — project context for Claude Code

## What this is
A drag-and-drop editor for dilution-refrigerator wiring diagrams (RF/microwave lines through
RT → 50 K → 4 K → Still → CP → MXC). Started from a hand-drawn lab-notebook sketch (not in the repo);
`src/examples/example.ts` is a neutral example with generic parts and no sample details. Keep it that way: no real
lab data, sample names or vendor guesses in the shipped example.

Origin: no existing open-source tool was found that combines (a) fridge-stage wiring diagrams,
(b) per-component catalogue data and datasheets and (c) measured S-parameters. The closest were Qucs-S
(Touchstone blocks, but circuit-style schematic, no stages, no inventory) and draw.io (good drawing and
custom metadata, no S-parameters). So we build our own.

## User
Experimental physicist (superconducting circuits / cQED: HEMTs, TWPA-style chains).
Wants precise, sourced statements; say "not sure" rather than guess. Researcher tone, not marketing.

## Principles (keep these)
1. **The Setup document is the single source of truth** (`src/model/types.ts`). The canvas, simulation,
   PDF export and version diff all derive from it. Never store state only in React Flow.
2. **Three levels of specificity**: `ComponentType` (generic: "HEMT") → `Part` (catalogue model with
   datasheet + vendor Touchstone) → `Instance` (physical unit: serial, measured Touchstone, position).
   Parameters resolve as type defaults < part nominal < instance override (`model/resolve.ts`).
   Cables are attached to connections (`Connection.cable` → `CablePart`).
3. **Stable ids + deterministic serialisation** (`model/serialize.ts`) so a setup file diffs cleanly in git.
   Layout-only moves are *not* hardware changes in `model/diff.ts`.
4. **Simulation-ready topology**: ports are named, two-ports declare `flow: [in, out]`, `flip` marks
   reversed mounting. Each type has a `sim` fallback model for when no Touchstone data exist.
5. **Symbols are pure SVG** (`symbols/Symbol.tsx`) so the PDF/SVG exporter can reuse them.
6. Mark uncertain information explicitly (e.g. `[unverified]` in notes). Never invent part numbers,
   datasheet URLs or specs.

## Layout
- `src/model/` types, resolve helpers, serialisation, diff (+ tests). `diff.ts` compares elements, wires and also definitions
  (custom types, used cable types, lines, stages: `SetupDiff.definitions`); `diffText.ts` is the pure text/Markdown formatter
  grouped by line (`npm run diff`, `scripts/diff.ts`) and holds `paramChanges`, shared with the inspector; `validate.ts` file
  consistency (`npm run check`), `checks.ts` = validate + design rules (open RF ports, line without RT element, isolator/amplifier
  wired against the line direction, judged from the wiring not `flip`), listed in the setup inspector and counted in the status bar
- `src/library/componentTypes.ts` built-in generic types, ports, params, sim fallback models (incl. DC wiring)
- `src/model/attachments.ts` PDF datasheets/manuals on parts or instances (paths only, files in the datasheets folder);
  `src/model/materials.ts` cable material colours; `src/model/categories.ts` category colours;
  `src/editor/autosave.ts` autosave in IndexedDB (shared by all tabs: last write wins); `src/editor/otherTabs.ts` detects other
  open tabs (BroadcastChannel) for the notice under the toolbar
- `src/library/registry.ts` type lookup `typeOf(id, setup)` (built-in, then `Setup.customTypes`) and custom-type
  editing. Use it instead of `TYPE_BY_ID` so user-defined types resolve.
- `src/library/componentLibrary.ts` component library import/export (`cryoschem/components@1`), merge with renames
- `src/library/templates.ts` insert twisted-pair DC looms
- `src/library/fromTouchstone.ts` new custom type + part (holding the file) + element from a Touchstone file dropped on the
  empty canvas (pure; dialog `editor/TouchstoneTypeDialog.tsx`, wired in App.tsx `offerTypeFromTouchstone`)
- `src/layout/` node geometry (sizes vary with ports per side: `nodeSize`/`nodeHeight`; port-name placement
  `portLabelLayout`, shared by canvas and export), the pure `tidySetup` layout, and `route.ts`: orthogonal wire
  router `routeWires(setup)` (libavoid-style: visibility grid + A* + channel nudging) used by the canvas, the exporter
  and `wireRoute`. Routes are derived, never stored; `wireRoute` caches per Setup object, so never mutate a routed setup.
  `labelBoxes.ts` (label size estimates, used by tidy and router), `layoutMetrics.ts` (crossings/overlaps),
  `tidyFixtures.ts` (test setups, e.g. 12-port chip fed by two SP6T switches)
- `src/render/` SVG/PDF export from the Setup only: `exportSvg.tsx` (pure, deterministic), `paper.ts` (presets, paper
  and journal sizes, all default line widths/fonts), `legend.ts`, `text.ts` (font metrics without DOM), `pdf.ts`
  (jsPDF + svg2pdf.js, loaded on demand, embeds an Arimo subset for Ω − µ ≈)
- `src/symbols/` SVG symbols; `customSvg.ts` sanitises user SVG by whitelist — never inject unsanitised markup
- `src/sim/` complex math, Touchstone parser (`touchstone.ts`: v1 `.sNp`, v2.0/2.1 keywords, `[Reference]` renormalisation), 2-port cascade, ideal models; experimental simulation: `generic.ts`
  (generic S-parameter models per type), `cables.ts` (COAX catalogue loss), `solve.ts` (N-port solver between two ports,
  ripple band), `lineTemp.ts` (line temperature), `noise.ts` (Friis added noise), `temperature.ts`; UI `editor/SimPanel.tsx`. Assumptions: `docs/SIMULATION.md`
  — keep it in step with the code
- `src/editor/` React Flow nodes, wire edge, context menu, palette, component-type editor, inspector, S-parameter plot
- `server/` Vite plugin + plain-Node middleware: PDF store (`datasheets.ts`), folder config (`config.ts`: env `CRYOSCHEM_DATASHEETS` >
  `cryoschem.config.json` > `./datasheets`). `scripts/serve.ts` = `npm run serve` (builds if stale, serves dist/ on 127.0.0.1 + the store);
  `start-cryoschem.{bat,command,sh}` are the double-click starters (source route). `http.ts` = the static + datasheets server shared by
  `npm run serve` and the standalone app (`standalone.ts`: data folder next to the exe if `datasheets/` or the config is there, else
  `Documents/CryoSchem`). Keep server code to plain `node:*` APIs: the app is compiled with Bun (`scripts/build-app.ts`, Bun version pinned there),
  smoke-tested by `scripts/smoke-app.ts` in `.github/workflows/release.yml` (Windows, macOS arm64, Linux x64; draft release on a v* tag).
  Installers: `scripts/package-app.ts` (`npm run package:app`) wraps the executables: Windows Inno Setup
  (`packaging/windows/cryoschem.iss`), macOS `CryoSchem.app` in a .dmg (`packaging/macos/`: launcher script asks for the
  datasheets folder on first start, runs the server in Terminal), Linux tar.gz with `packaging/linux/install.sh`. All three
  write `cryoschem.config.json` in the same data folder `dataRootFor` picks: keep them in step when that rule changes.
  Icons: `scripts/make-icons.ts` (from docs/logo.svg into build/icons/, not committed)
  `.github/workflows/pages.yml` deploys the site (`npm run site` = `scripts/build-site.ts`: landing page from `site/`, plain
  HTML/CSS/JS, at the root; web demo in `app/`; no datasheet server there), `ci.yml` runs typecheck/test/build
- Release files: `LICENSE` (MIT), `THIRD-PARTY-NOTICES.md` (generated by `npm run notices` from a real build; regenerate when
  runtime dependencies change; every build copies both into dist/), `CHANGELOG.md`, `CITATION.cff`. Version in package.json (shown in the toolbar)
- `setups/` is git-ignored: the user's own setup files stay local. Never commit them
- `datasheets/` (default PDF folder, not in the setup): `parts/<part-id>/*.pdf`, `units/<unit-id>/*.pdf`. `Attachment.file` is the path
  relative to the configured folder (`model/datasheetPath.ts` sanitising/validation shared by editor and server;
  `model/attachments.ts`, `editor/Attachments.tsx`, `editor/datasheetApi.ts`, `editor/DatasheetsFolder.tsx`). Never store PDF bytes in the setup
- Dropped files: `editor/fileDrop.ts` (PDFs + Touchstone in one drop; Touchstone = `.sNp` name or a `[Version]` first line, used by the canvas and the inspector's `DropZone`s);
  `model/touchstoneAttach.ts` (classify, validate incl. port count via `resolve.ts dataPortOrder`, store in `Setup.files`).
  Fill from PDF: `model/pdfFill.ts` (pure: text lines → proposals with snippet/page, apply), `editor/pdfText.ts` (pdf.js +
  worker via `?url`, loaded on demand; left out of the single-file build via `PDF_TEXT_AVAILABLE` in `editor/pdfFillStore.ts`),
  `editor/PdfFillDialog.tsx` (lazy review dialog). Vector charts: `editor/pdfGraphics.ts` (text runs + stroked paths from pdf.js)
  → `model/pdfCharts.ts` (pure: axes, legend, curves) → `pdfFill.ts` chart proposals (Touchstone, noise data `sim/noiseData.ts`,
  medians; couplers → 4-port file, assumptions in docs/SIMULATION.md; no switch files). Text values carry a temperature
  (same line, column header, heading above), written to the notes on apply. Never auto-apply proposals; S-parameters only
  from Touchstone files or vector-chart curves (never traced pixels)
- `src/examples/example.ts` example setup; `src/examples/example.json` = serialised form (`npm run example`)
- `docs/ROADMAP.md` planned work and design notes

## Commands
`npm install` · `npm run dev` · `npm test` · `npm run typecheck` · `npm run build` · `npm run build:single`
(single self-contained HTML; no attachments) · `npm run serve` (local server incl. datasheets) · `npm run build:app [-- all|<target>]`
(standalone executables in release/) · `npm run package:app [-- all|<target>]` (installers; Windows needs Inno Setup 6) · `npm run icons` · `npm run notices` · `npm run site` (Pages site in build/site/) · `npm run example` (regenerate src/examples/example.json).
`npm run diff -- a.json b.json [--markdown]` (or `<file> --rev <git revision>`) prints the hardware changes between two setups, grouped by line; exit 0/1/2.
`npm run check -- <setup.json> [--write|--tidy]` validates a setup file (`model/validate.ts`); `npm run check -- --types [filter]` lists types and ports.

## Editing setup files (as an agent)
When asked to change a wiring diagram, edit the setup JSON directly and follow `docs/AGENT-EDITING.md` (format, ids,
positions, rules). Run `npm run check` after every edit. The app reloads a file opened via Open… / Save as… live
(polls its File System Access handle; one undo step per change from disk).

## Stack notes
Vite 8, React 18, TypeScript 7, @xyflow/react **v13**: change handlers receive a Changeset —
use `changes.applyTo(nodes)` (there is no `applyNodeChanges` export in v13).
Connections use `ConnectionMode.Loose`; every port is a `source` handle. `forceColorMode` follows the app theme
(`editor/theme.ts`: light / dark / system; colours are CSS variables, dark set under `:root[data-theme='dark']`;
plots use `editor/plotColors.ts`; exports never use the theme). Edits go through `update(fn, coalesceKey?)`: one call = one undo step; only
edits with the same key within 1 s merge (typing in one field). Don't throw inside `fn` (it runs in a state
updater): validate first. Positions are saved to 0.1 px because tidy may put a node off the 5 px grid so ports align.
React Flow ends edges at the outer edge of the port handle; `WireEdge` moves them back onto the node border
(`PORT_HANDLE_PX`). Port kinds `rf`/`dc-bus`/`dc-pair` decide the wire style (`wireStyle`). The export dialog is
lazy-loaded (it pulls in `react-dom/server`); jsPDF's optional deps (html2canvas, canvg, dompurify) are aliased to
`src/render/optionalDepStub.ts` in `vite.config.ts` — don't call `doc.html()` or `addSvgAsImage()`.
