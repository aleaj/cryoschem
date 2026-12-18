# Changelog

All notable changes. Versions follow [semantic versioning](https://semver.org/); the setup file format is versioned
separately (`cryoschem/setup@1`).

## [Unreleased]

### Added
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
  baseline" is now **Baseline**); the inspector shows the parameters before datasheets and ports, the Ports section
  starts collapsed, long help texts became tooltips, the type name is no longer repeated in the header; the ripple
  band toggle is in the S-parameters tab; duplicate readouts (zoom and compare in the status bar, a second
  "Delete connection" button, the palette's disabled Export) are gone.

### Fixed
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
  (`flip: false`, `params: {}`) count as absent.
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
