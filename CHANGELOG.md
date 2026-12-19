# Changelog

All notable changes. Versions follow [semantic versioning](https://semver.org/); the setup file format is versioned
separately (`cryoschem/setup@1`).

## [Unreleased]

### Added
- **Dark mode**: the button at the right end of the toolbar switches light → dark → as the system; the choice is kept per
  browser. Category and cable-material colours are drawn lighter on dark so dark ones stay visible (same hue); plots
  change colours too. Exports (SVG, PDF, Copy image) and copied plots stay black on white. The landing page follows the
  system setting.
- **Setup checks** in the setup inspector: the problems `npm run check` reports, plus open RF ports, lines with no
  element at room temperature, and isolators or amplifiers wired against the line direction (judged from the wiring, not
  from `flip`). Ports usually left open (spare switch throws, unused sample pads, instruments, the cold end of a line
  going to a sample that is not drawn) are not reported. Click a check to select the element and centre the view; the
  status bar shows the count when there is something to report.
- **Stage temperatures in kelvin** for the simulation, in the setup inspector (empty: read from the text, shown in grey).
  `npm run check` reports a `temperatureK` that is not a number > 0.
- **Find** (Ctrl+F or the search button): elements by label, serial number, part, type, line, tag or notes; Enter or a
  click selects the element and centres the view on it. A hyphen also finds an en dash or minus sign (4-8 finds 4–8 GHz).
- **Keyboard shortcuts** list: press `?`, or More ▾ → Keyboard shortcuts.
- **Recent files** (Edge, Chrome): More ▾ and the empty canvas list the last files opened or saved; a click opens one
  again without the file dialog (the browser asks for permission once per visit). A file that was moved or deleted is
  taken off the list with a message.
- **Click to add**: a click (or Enter) on a palette item adds the component in the middle of the view, next to the
  previous one (never on top of an element); Enter in the palette search adds the first match. Dragging onto a stage still works.
- **Compact view** on phones and small touch screens: no palette, elements cannot be moved, wired or deleted, tapping an
  element opens its details as a bottom sheet (label, serial, notes and values stay editable). Fit view uses the narrow
  screen (small margins, the stage labels kept clear); Find shows the element above the sheet. Desktop windows keep the
  full editor.
- **Touchstone 2.0 / 2.1** files are read: `[Number of Ports]`, `[Two-Port Data Order]`, `[Matrix Format]`
  Full/Lower/Upper, rows wrapped over several lines, `[Noise Data]` (read, not used by the simulation). Any file name
  works (e.g. `.ts`). Errors give the line number and what was expected. With different `[Reference]` resistances per
  port the data are renormalised to 50 Ω; a single reference other than 50 Ω is noted on the element (not converted).
- **Component type from a Touchstone file**: drop an `.sNp` / Touchstone 2 file on the empty canvas; a dialog asks for
  name and category, then adds a type with the file's ports, a part holding the file as vendor S-parameters, and one
  element at the drop point (one undo step).
- `npm run diff -- a.json b.json` prints the hardware changes between two setup files, grouped by line (`--markdown` for
  pull-request comments, `--rev <git revision>` to compare a file with an earlier commit). Exit code 0: no changes,
  1: changes, 2: error.
- Compare and diff also list edits to custom type definitions (ports, parameters, simulation model), cable types
  (material, loss), lines and stages, and what changed on a wire's cable.
- While comparing (Baseline or Compare…), the setup inspector lists the changes **grouped by line**, as `npm run diff`
  does; click an added or changed item to select it, **Copy** gives the list as Markdown. A wire dragged to another
  port shows as one changed wire ("was A – B"), with its old place drawn dashed.
- A notice under the toolbar when CryoSchem is open in a second tab of the same browser (the autosave is shared: the last
  write wins). The browser tab title shows the file name, with ● while there are unsaved changes.
- HEMT: optional **drain voltage, drain current and gate voltage** (operating bias; not used by the simulation). Fill from
  PDF reads them from bias tables and labelled lines, not from maximum-ratings tables.
- Fill from PDF: values read from text carry their **measurement temperature** (same line, table column or the heading
  above). A table with e.g. 300 K and 4 K columns gives one proposal per temperature. An applied value gets a line in the
  notes, e.g. "Gain 40 dB at 4 K (Fill from PDF: report.pdf, p. 2)".
- Fill from PDF: **directional couplers** get a 4-port Touchstone file from coupling, insertion loss, isolation or
  directivity, and return loss curves. Entries without a curve come from the generic model, phases are assumed (stated
  in the file), and nothing is proposed if the result would be clearly non-passive. Switches are not read: a file would
  fix one switch state (docs/SIMULATION.md).
- Cable labels are drawn once per run of the same cable (e.g. on the top segment of a DC loom instead of on every
  segment), on the canvas and in exports.
- **Fill from PDF reads vector charts**: the curves of charts drawn as vector graphics (as spreadsheet-made test reports
  and datasheets usually are) are read exactly, from the plotted points in the PDF, not traced from pixels. Axes come
  from the tick labels snapped to the grid lines; curves are named from the legend (colour and dash pattern, so solid,
  dotted and dashed curves of one colour are told apart); with two y axes each curve goes to the axis whose title names
  it; the temperature comes from the legend ("@3K"), chart title or heading ("Tamb=5 K"). Works for any vendor; image-only
  plots give nothing. From the curves the dialog proposes, coldest measurement first:
  - amplifiers: a Touchstone file with |S21| from the gain curve (other S-parameters written as 0 and said so in the
    file), **measured noise temperature vs frequency** from the noise curve, and the median gain and noise temperature
    over the band;
  - isolators, attenuators, filters and other 2-ports: a 2-port file from transmission (S21 / insertion loss), isolation
    (S12) and port match (S11) curves (reciprocal elements: S12 = S21); circulators: a 3-port file, ports assumed alike;
    plus the median insertion loss, isolation, return loss or attenuation.
  A test report's curves go to the unit; typical datasheet curves go to the part; curves labelled with the unit's serial
  number (e.g. one of ten units in a plot) go to the unit. A preview of each curve is shown.
- Fill from PDF also reads unlabelled title lines (model before "s/n", the manufacturer whose name matches the web
  address, a frequency range at the start of a title), a model from a table row that names the element type, and table
  values after a frequency condition ("Insertion loss   4-8 GHz   0.17   dB"). Each is marked as not labelled.
- **Measured noise data** of a unit (`measured.noiseFile`): used by the added-noise simulation inside its frequency range;
  shown with a plot in the inspector.
- Circulator and isolators: parameters **Insertion loss**, **Isolation**, **Return loss**, used by the generic simulation
  model when set (unset: the previous assumed values).

### Changed
- `measured.file` is optional (a unit can have noise data only). S-parameters that are exactly 0 throughout (not in the
  data) are not drawn in the inspector plot.
- Simulation: generic models are **matched** by default (no impedance mismatch). Before, every port without data
  was assumed at −20 dB return loss, which gave large ripple in |S11|/|S22| set by that assumption alone. Reflections
  now come only from Touchstone data, a *Return loss* parameter (isolator, circulator), open sample ports and filter
  stop bands.
- Simpler interface: the toolbar fits on one row (Example and the datasheets folder are under **More ▾**; "Set
  baseline" is now **Baseline**; while comparing, the baseline and the number of changes are shown in the status bar,
  where a click lists the changes and × stops comparing, and the Baseline or Compare… button stays pressed); the inspector shows the parameters before datasheets and ports, the Ports section
  starts collapsed, long help texts became tooltips, the type name is no longer repeated in the header; the ripple
  band toggle is in the S-parameters tab; duplicate readouts (zoom in the status bar, a second
  "Delete connection" button, the palette's disabled Export) are gone.

### Fixed
- Fit view left a fixed 150 px for the stage labels, so long stage names covered the first line; the margin now follows
  the label text.
- Arrow keys on a selected element moved it on screen only (the file, the stage and the wires did not follow). They now
  move the selected elements 5 px (Shift: 20 px), one undo step per burst of presses, and do nothing while a dialog is
  open (React Flow's own arrow-key move, which also ran and snapped to the grid, is switched off).
- Compare: a wire dragged to another port (same wire id) was listed as removed and its new place not at all; it is now
  one changed wire ("was A – B"), with the old place drawn dashed.
- Keyboard shortcuts (R, H, V, Ctrl+Z, Ctrl+D …) no longer act on the diagram behind an open dialog.
- The diagram is fitted in view on load once its elements are measured (it could open zoomed onto one element or
  show only part of the setup).
- Compare shows changed parameters by name and unit ("Attenuation: 20 dB → 23 dB") instead of JSON.
- Plot axes with very large or small values use exponents (6e11 instead of 600000000000); no "−0 dB" in model labels.
- Collapsed inspector sections are remembered by their full name (the old key dropped everything after the first "s").
- Datasheet server: `GET /api/datasheets/<file>` sent the PDF's size as Content-Length with a short JSON body, which broke
  the HTTP connection; the PDF size is now in `X-Bytes`. The static server also refuses backslashes in paths.
- Simulation: with start and end not joined (e.g. an open sample) and a line terminal's bottom port picked, each end now
  looks down its line instead of into the unwired RT port; an amplifier with Touchstone data but no gain parameter
  counts as an amplifier in the noise cascade; a coupling entered as "−20 dB" means 20 dB; an opaque element
  (|S21| = 0) no longer gives NaN shares; the start frequency must be above 0 Hz.
- Fill from PDF: a curve with a vertical step (two vertices at one frequency) gave noise data and Touchstone files
  with repeated frequencies; such vertices are merged. Values for "the part" go to a part created in the same step.
- Compare: an edit of a catalogue part (model, values, vendor data) marks every element using it; empty values
  (`flip: false`, `params: {}`, a parameter or cable field left empty, `cable: {}`) count as absent. A wire deleted
  and another wire dragged onto its ports is one removed and one reconnected wire (the removed one was not listed and
  the moved one was drawn as removed).
- The paperclip on elements with a datasheet is white on its badge again (it took the element's ink colour).
- `npm run check` reports a missing or unreadable part Touchstone file, an unreadable measured file and duplicate tag ids.
- Touchstone files with an incomplete last point, unsorted 2-port data, infinite values or a non-numeric `R` are rejected.
- Component libraries include the vendor Touchstone files of their parts; a reference without data is dropped on import.
- Custom SVG symbols: values with a backslash (CSS escapes) are dropped, so `url(` cannot be spelled past the filter.

## [1.1.0] - 2026-12-15

### Added
- **50 Ω termination on a port**: tick "50 Ω" next to a port in the inspector (or right-click the port) to put a
  termination directly on it, drawn as a small load at the port, instead of a separate termination element and wire.
  Stored as `terminatedPorts` on the element (a hardware change in the version compare); a terminated port takes no
  wire. The simulation loads it like a termination element.
- **Heated load with thermometer** (`rfthermometer`, Thermometry): a temperature-controlled 50 Ω load for
  noise-temperature calibration, one RF port `p` (top); simulated as a matched load (its temperature is not used).
- **Touchstone files by drag and drop**, like PDFs and in the same drop (mixed drops work): a `.s1p` … `.s9p` (any
  case, any N) dropped on an element or on the inspector's S-parameters section becomes the unit's measured data; dropped
  on the Part section, the part's vendor / datasheet data. The file is checked before it is stored (it must parse, its
  data must fit the port count of its name, e.g. a 2-port file named `.s1p` is refused), a port count that differs from the
  element's RF ports is shown with the simulation's port mapping and must be confirmed, and replacing existing data asks
  first. Touchstone data live in the setup, so this works without the local server (web demo too). The "Attach .sNp"
  buttons use the same checks.
- **Fill from PDF** (review dialog): after a PDF is attached (or with "Read values…" on an attachment) its text is read in
  the browser (pdf.js) and labelled values are proposed: serial number, model / part number and manufacturer, and the
  component type's numeric parameters with a unit (gain, noise temperature, attenuation, band, …; units converted). Each
  proposal shows the line and page it was read from, plus notes such as "typical" or "lower bound (>)"; nothing changes
  until values are ticked and applied (one undo step). Values on plots and S-parameters are not read from PDFs. PDFs that
  need a password to open, and scanned PDFs without a text layer, are reported plainly. pdf.js is loaded only when a PDF
  is read; the single-file build leaves it out (the feature is not offered there).
- docs/AGENT-EDITING.md: how an agent fills a unit from its attached PDF.

### Changed
- The **directional coupler** is drawn mirror-symmetric: main line in (bottom) → out (top), coupled line beside it
  drawn as a U whose ends leave on the left: iso next to out, cpl next to in. Before, iso was on the top side. Port ids
  are unchanged, so existing files keep their wires; wires to iso are routed to its new place (layout only).
- **Tidy layout**: a load element on a side port (e.g. a 50 Ω termination element on a coupler's iso port, now on the
  left) sits beside its host in the host's row, or in the row above when a wire into another port on that side (the
  coupler's cpl) needs the row; before, side-port loads always took the host's row.
- The **example** terminates the couplers' iso ports with `terminatedPorts` instead of separate termination elements
  and wires; the Drive 2 coupler sits right of the Drive 2 column, so the drive enters its cpl port from the left.
- Port names: a top / bottom port name whose right neighbour carries a 50 Ω termination glyph is written left of its
  lead (it used to run into the glyph and was left out of the export).
- The 1.0 thermometer (two DC pins a, b) is now named **Resistance thermometer (DC sensor)**; its id `thermometer`
  and its pins are unchanged, so existing files load as before.

### Fixed
- **Wires never lie on top of each other** (canvas and export): parallel wires keep a minimum gap, also next to
  elements and where ports happen to line up; a channel too narrow for the usual spacing gets the widest spacing that
  fits. Routing is also about 30 % faster.
- A wire from a top / bottom port with its name beside the lead (e.g. switch port numbers) turns only past the name,
  not along the row of names.
- Export: element text starts past the port names written outside on that side of the element (e.g. `in` of a
  rotated coupler overlapped the text), as on the canvas.

### Dependencies
- `pdfjs-dist` (Apache-2.0), loaded on demand.

## [1.0.0] - 2026-12-14

First public release.

### Added
- **Standalone app** for Windows, macOS and Linux: one executable with the app and the local server; no Node.js
  needed. It opens CryoSchem in the default browser and stores attached PDFs in `Documents/CryoSchem/datasheets`
  (or a `datasheets` folder next to the app). Built with Bun; smoke-tested on all three systems in CI.
- **Installers**: Windows setup (`CryoSchem-Setup-windows-x64.exe`) that asks for the install folder, a desktop
  shortcut and the datasheets folder, with Start-menu entry and uninstaller (per user, no admin rights needed);
  macOS disk image with `CryoSchem.app` (asks for the datasheets folder on first start); Linux archive with
  `install.sh` (install folder, applications-menu entry, desktop shortcut, datasheets folder; `uninstall.sh`).
  Uninstalling never removes the data folder or datasheets. The portable Windows `.exe` is also published.
- The app icon is the CryoSchem logo on Windows (exe, installer, shortcuts), macOS and Linux.
- **Web demo** on GitHub Pages and a single-file HTML build (no PDF attachments there).
- Editor: stage bands, lines, component library (RF chain, DC looms, room-temperature instruments), custom types,
  catalogue parts and physical units, tags, cable materials, tidy layout with an orthogonal wire router, rotate / flip /
  scale, copy and paste, undo/redo, autosave.
- PDF datasheets by drag and drop, stored in a datasheets folder (never inside the setup file).
- Export to SVG and vector PDF: detailed lab sheet or publication figure at journal widths; copy image.
- Version compare against a baseline or a saved file; Save / Save as with live reload of the open file.
- Agent editing: `npm run check` validates a setup; guide in docs/AGENT-EDITING.md.
- **Simulation (experimental)**: S-parameters between two picked ports, line temperature, added noise (Friis).
  Assumptions in docs/SIMULATION.md.
- MIT licence, third-party notices, citation file, CI.

### Changed
- The shipped example is a neutral setup with generic parts (`src/examples/example.json`).
- Unsaved changes to an open file now ask before the tab closes; an error screen replaces a blank page after a crash.
