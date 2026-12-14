# Changelog

All notable changes. Versions follow [semantic versioning](https://semver.org/); the setup file format is versioned
separately (`cryoschem/setup@1`).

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
