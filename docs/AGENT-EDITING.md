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
  "schema": "cryoschem/setup@1", "id": "cooldown-18", "name": "Cooldown 18",
  "stages": [ { "id": "RT", "label": "RT", "temperature": "300 K", "height": 110 }, … ],   // top to bottom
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
  `flipH`, `rotation` (90/180/270), `scale`, `portLabels`, `hiddenPorts`.
- **Wire** (`connections[]`): ends are `{component, port}` with a port id of that element's type. Two-ports have
  ports `1` (top) and `2` (bottom) and flow 1 → 2. One wire per port.
- **Ids**: keep existing ids. New element ids: short and readable, e.g. `<line>-<what><stage>` (`in2-a4k`); new wire
  ids: `w-<from>.<port>-<to>.<port>`.
- **Stages and positions**: stage bands are stacked from y = 0 in the order of `stages`, each `height` px tall. An
  element belongs to the stage its box centre is in (most elements are 44 × 44 px). Elements of one line share the
  same `x`; to insert an element into a line, give it the line's `x` and a `y` inside the right stage band, clear of
  the other elements, and rewire: replace the wire A→B by A→new (port 1) and new (port 2)→B.
- Layout fields (`position`, `rotation`, `scale`, `flipH`, stage heights, tags) are not hardware changes in the
  app's version compare; types, parts, params, serials and wires are.
