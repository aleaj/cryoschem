# Simulation (experimental) — design and assumptions

Status: **experimental, first version** (December 2026; not yet cross-checked against scikit-rf). This file is the reference for what the simulation computes and what it
assumes. Every assumption listed here is shown next to the results in the app. Numbers marked *assumed* are
placeholders chosen by us, not measured or published values; replace them with data where you have it.

Three calculations:
1. **S-parameters between two ports** chosen in the diagram.
2. **Line temperature** (thermal photon number at the device) of input / drive lines.
3. **Added noise** of an output (amplification) chain, by the Friis formula.

## 1. S-parameters between two ports

### Engine
Own TypeScript code in the browser (`src/sim/solve.ts`); nothing to install. Qucs needs a local installation and does not run
in the browser; scikit-rf is Python (in the browser only via Pyodide, ~20–30 MB). A one-time check against scikit-rf
offline is planned; so far the solver is tested against hand calculations (`src/sim/solve.test.ts`).

Method (as scikit-rf `connect` / `innerconnect`): every element is an N-port S-matrix, every wire a matched 2-port
(connector loss + cable loss, phase from its length). Per frequency, blocks are joined one port pair at a time
(sub-network growth; joining ports k and l of one block uses the standard formula, R. C. Compton, "Perspectives in microwave circuit analysis", Proc. 32nd Midwest Symp. Circuits Syst. (1989), cited by and as implemented in scikit-rf `innerconnect_s`); at the end every port other than
the two chosen ones is terminated with the default reflection Γ0 = 0 (matched). Runs on the main thread in chunks of 50 frequencies
(1001 points: ≈ 0.3 s without, ≈ 4 s with the ripple band, for a 13-element line).

What is in the network:
- Elements with a model (measured / vendor / generic, below) on the connected sub-network of the start port.
- Elements **without** a model (an RT instrument such as a VNA or OPX, a custom type without a sim model) are **not**
  simulated through: their ports act as connectors, i.e. reference planes. The wires that end on them are terminated
  with Γ0 = 0 (matched); if the start or end port is on such an element, the reference plane is the end of the wire there.
- **Samples** (type "Sample / device"): every port **open** (|Γ| = 1, fully reflective) by default. The parameter
  "Through connections (simulation)" joins ports in pairs, e.g. `L1-R1, 2-3`, for a transmission measurement: each pair is
  an ideal thru (0 dB, matched like every element), the other ports stay open. A measured or simulated
  Touchstone file of the chip replaces this.
- A picked port is a reference plane between its element and its wire. The side measured is the one that joins start
  and end: e.g. a line terminal's wired bottom port looks down the line, an attenuator's input picked as the end with the
  start above it looks up the wire, a circulator port wired onward looks into the circulator. The other side is
  terminated with Γ0. Both ends of one wire picked: the wire alone.
- If start and end are not joined (e.g. through an open sample), |S21| = |S12| = 0 and S11, S22 are each side on its own
  (e.g. the open sample reflecting back up the line); each end then looks into the side with more of the network (for a line terminal's wired bottom port: down the line). The app says why.

### Use
- **Simulate β** in the toolbar → click the start port, then the end port (or drag from one to the other; no wire is
  added). Port 1 = start, port 2 = end. Picked ports are green / red. Esc leaves.
- Frequency range (with units: "0.1 MHz", "20 GHz") and number of points; default **0.1 MHz – 20 GHz, 1001 points, linear**.
- Plot of |S21|, |S12|, |S11|, |S22| (dB, drawn down to −120 dB; the readout shows the value). CSV export of all curves.
- Every plot: drag a box to zoom (a flat drag zooms the frequency only), double-click or "Reset zoom" to go back;
  "Copy" puts the plot as shown (title, legend, axes) on the clipboard as a 300 dpi PNG.
- Tab *Models & assumptions* lists, for each element, the model used: *measured* (unit's Touchstone) > *vendor* (part's
  Touchstone) > *generic* (below), and each wire with its loss.
- Touchstone files (`src/sim/touchstone.ts`): version 1 (`.sNp`, port count from the name) and 2.0 / 2.1 (port count
  from `[Number of Ports]`, any file name; `[Two-Port Data Order]`, `[Matrix Format]` Full / Lower / Upper, wrapped
  rows, `[Noise Data]` read but not used). S-parameters only. All data are used as if referred to **50 Ω**: a
  Touchstone 2 file whose `[Reference]` gives different resistances per port is renormalised to 50 Ω (power waves,
  real references, S' = K(S − Γ)(I − ΓS)⁻¹K⁻¹); a file with one reference other than 50 Ω (option line `R`, or equal
  `[Reference]` values) is **not** converted, and the element's notes say so. Touchstone 1.1 per-port `R n1 … np` on
  the option line is not read (only the first value). Mixed-mode files are rejected.
- A type made from a Touchstone file dropped on the empty canvas (`src/library/fromTouchstone.ts`) has no generic model
  (`sim: none`): it is simulated only from its part's file. Data port k is port "k"; a 2-port has flow 1 → 2.
- Switches have a parameter "Selected throw (simulation)" (default 1).

### Default assumptions (all *assumed*)
| What | Model |
|---|---|
| Every element, every port | **matched** (\|S_ii\| = 0, no impedance mismatch). Reflections come only from Touchstone data, a *Return loss* parameter (isolator, circulator), open sample ports and filter stop bands. Until v1.1.0 every port was assumed at −20 dB return loss, which gave large, arbitrary ripple in \|S11\|/\|S22\| |
| Every wire (connector pair) | insertion loss **0.1 dB**, matched |
| Unconnected ports | terminated with matched loads |
| Port with a 50 Ω termination on it (`terminatedPorts`) | loaded like a termination element: matched (the connector loss of a wire to a separate termination is left out). Because unconnected ports are loaded the same way, the S-parameters do not change when a free port is ticked as terminated; the tick records the hardware. Listed in the element's notes |
| Attenuator | −A dB, flat, reciprocal |
| Isolator | 0 dB forward, −20 dB reverse; with the parameters *Insertion loss*, *Isolation*, *Return loss* set: those values in band (return loss sets \|S11\| = \|S22\|) |
| Dual-junction isolator | 0 dB forward, −40 dB reverse; parameters as for the isolator |
| Circulator (3-port) | 0 dB in the circulation direction, −20 dB isolation against it, or the *Insertion loss* / *Isolation* / *Return loss* parameters when set; outside the band, where the isolation tapers to 0 dB, both are scaled down together so the circulator stays passive (at 0 dB isolation: −3 dB each way) |
| Directional coupler | coupled −C dB (C taken as positive: "−20" means 20 dB), through √(1 − 10^(−C/10)), directivity 20 dB (all scaled down together if needed to stay passive) |
| Switch (SPnT) | selected throw 0 dB, other throws −60 dB |
| HEMT, TWPA | gain G from the element's parameters, reverse −40 dB |
| Low-pass filter | ideal brick wall: 0 dB up to the cut-off, **−60 dB** above (stop band reflective: \|S11\| = √(1 − \|S21\|²)) |
| Band-pass filter | ideal brick wall: 0 dB inside fMin–fMax, **−60 dB** outside (reflective) |
| Eccosorb filter | **0.1 dB**, frequency independent (placeholder; real loss depends strongly on material, length and frequency) |
| Termination | matched |
| Heated load with thermometer (`rfthermometer`) | matched 50 Ω load like the termination; its temperature is not used by the simulation |
| Sample / device | all ports open (Γ = +1); pairs listed in "Through connections" are ideal thrus |

**Outside the band** (fMin–fMax) of isolators, circulators and amplifiers: isolation and gain taper linearly in
log-frequency from their in-band value at the band edge to 0 dB one octave outside the band; transmission of passive
parts is unchanged. This shape is *assumed* (real roll-off depends on the part); the out-of-band part of the plot is
not yet marked in the plot (the *Models* tab lists which elements have a band).

The HEMT parameters *Drain voltage*, *Drain current* and *Gate voltage* record the operating bias; the simulation does
not use them.

### Touchstone files made from datasheet charts (Fill from PDF)
A Touchstone file replaces the element's generic model (ports in the type's port order, `model/resolve.ts`
`dataPortOrder`; two-ports in `flow` order; outside the file's frequency range the end values are held). Fill from PDF
(`src/model/pdfFill.ts`) makes such files from the curves of vector charts; what a chart does not give is stated in the
file's `!` header:
- **Amplifiers**: |S21| from the gain curve; phase, S11, S12, S22 written as 0.
- **Isolators, circulators, other 2-ports**: transmission, isolation, port match when plotted; the rest 0; phases 0; ports
  assumed alike.
- **Directional couplers** (`.s4p`): needs a coupling curve; insertion loss, isolation (or directivity: isolation =
  coupling − directivity) and return loss when plotted, from any chart at the same temperature. Entries without a curve
  take the generic coupler's values (lossless through √(1 − |C|²), directivity 20 dB, matched ports). The four ports are
  assumed alike: through in→out = cpl→iso, coupling in→cpl = out→iso, isolation in→iso = out→cpl, reciprocal. Charts give
  magnitudes only; the phases are *assumed*: through 0°, coupled and isolated paths 90° (as the generic coupler), reflections
  90°, i.e. in quadrature with the through path (with reflections in phase with the through path, a matched-looking
  reciprocal 2-port with |S11|² + |S21|² = 1 would have a gain of |S11| + |S21| > 1 for some input). Where the matrix is not
  passive (largest singular value > 1, e.g. from reading errors) it is scaled down at that frequency and the file says by
  how much; when more than 0.5 dB would be needed, no file is proposed (the curves do not fit together as read, e.g. an
  insertion loss that leaves out the coupled power of a 3 dB hybrid). The phases matter only where several paths or
  reflections interfere (ripple, a recombined coupled path); between two ports of a coupler whose other ports see matched
  loads they do not change |S|. Curves named S21,
  S31, … are not used for couplers, because the vendor's port numbering is not known.
- **Switches**: no file. A Touchstone file replaces the switch model whatever its *Selected throw*, so a file from an
  insertion-loss and an isolation curve would freeze one switch state (and a datasheet usually plots one typical throw).
  Switches keep the generic model.

### Cables and reflections
Cable loss per cable type, from the COAX CO., LTD. *Cryogenic catalogue 2022* (values in dB/m, 300 K / 4 K;
transcribed from the catalogue tables; please verify against the PDF before relying on them):

| Cable | 0.5 GHz | 1 GHz | 5 GHz | 10 GHz | 20 GHz |
|---|---|---|---|---|---|
| SC-086/50-SS-SS | 7.3 / 4.7 | 10.3 / 6.6 | 23.0 / 14.8 | 32.7 / 20.9 | 46.4 / 29.5 |
| SC-086/50-CN-CN | 5.4 / 4.1 | 7.7 / 5.7 | 17.1 / 12.8 | 24.3 / 18.1 | 34.6 / 25.7 |
| SC-086/50-SCN-CN | 2.1 / 1.0 | 3.0 / 1.5 | 6.7 / 3.2 | 9.5 / 4.6 | 13.4 / 6.5 |
| SC-086/50-B-B | 2.3 / 1.8 | 3.3 / 2.5 | 7.4 / 5.6 | 10.6 / 7.9 | 15.2 / 11.2 |
| SC-086/50-SB-B | 1.4 / 0.5 | 2.0 / 0.7 | 4.4 / 1.6 | 6.3 / 2.2 | 8.9 / 3.1 |
| SC-086/50-SSS-SS | 2.6 / 1.2 | 3.7 / 1.7 | 8.3 / 3.7 | 11.7 / 5.2 | 16.5 / 7.4 |
| SC-086/50-NbTi-NbTi | 7.6 / – | 10.7 / – | 24.0 / – | 34.1 / – | 48.3 / – |
| SC-219/50-SS-SS | 3.0 / 1.9 | 4.2 / 2.6 | 9.4 / 5.9 | 13.5 / 8.3 | 19.2 / 11.7 |
| SC-219/50-SSS-SS | 1.0 / 0.5 | 1.5 / 0.7 | 3.3 / 1.5 | 4.6 / 2.1 | 6.5 / 2.9 |
| SC-219/50-CN-CN | 2.4 / 1.6 | 3.4 / 2.3 | 7.6 / 5.1 | 10.8 / 7.2 | 15.5 / 10.2 |
| SC-219/50-SCN-CN | 0.8 / 0.4 | 1.2 / 0.6 | 2.7 / 1.3 | 3.8 / 1.8 | 5.3 / 2.6 |
| SC-219/50-B-B | 0.9 / 0.7 | 1.3 / 1.0 | 2.9 / 2.2 | 4.1 / 3.2 | 5.8 / 4.5 |
| SC-219/50-SB-B | 0.6 / 0.2 | 0.8 / 0.3 | 1.8 / 0.6 | 2.5 / 0.9 | 3.5 / 1.2 |
| SC-219/50-NbTi-NbTi | 3.0 / – | 4.3 / – | 9.6 / – | 13.6 / – | 19.4 / – |

Source: http://www.coax.co.jp/wcaxp/wp-content/uploads/2022/10/Cryogenic_catalogue_2022.pdf (pp. 2–3, 6–7). For NbTi
at 4 K the catalogue gives only "less than 0.5 dB" (SC-086) / "less than 0.3 dB" (SC-219) without saying per metre or
total; we use **0 dB/m below 9 K (superconducting) and flag it**.

- Model: log-log interpolation between the five catalogue points (reproduces them exactly); outside 0.5–20 GHz
  extrapolated ∝ √f from the nearest point (the tables rise ≈ √f: ×6.4 from 0.5 to 20 GHz, √40 = 6.3; *assumed* outside).
- Built-in cable presets (`src/library/cables.ts`, offered in every setup's cable list): UT-085 SS-SS → SC-219/50-SS-SS,
  UT-085 NbTi-NbTi → SC-219/50-NbTi-NbTi, UT-085 Al-Al → **0 dB/m at all frequencies and temperatures** (*assumed*, no data; model "lossless (assumed)").
- Which cable: the cable part's `catalog` field (inspector: "Loss model (simulation)") (e.g. "SC-086/50-SS-SS"), else a catalogue name found in the part
  name. Other cables: their own "loss dB/m at f" values, scaled ∝ √f; no data → connector loss only (listed as a warning).
- Temperature: the 300 K values at and above 300 K, the 4 K values at and below 4 K, linear in T in between (*assumed*; the
  catalogue gives only the two temperatures). Cross-check: Krinner et al. (2019) quote UT-85-SS-SS at 6 GHz going from 9.7 dB/m (RT)
  to 8.2 dB/m (4 K), a smaller reduction than the catalogue's SC-219-SS-SS (≈ ×0.63). Unresolved.
- A cable between two stages: half of its length at each end's stage temperature.
- **Phase**: when a wire's cable has a length, the electrical length is L/v with v = 1/(Z0·C) ≈ 2.09·10⁸ m/s
  (≈ 0.70 c; from the catalogue's 95–96 pF/m at 50 Ω, PTFE dielectric), so reflections add coherently and the ripple
  is computed. Wires **without** a length are taken as **0 length** by default (no cable loss, no phase): one solution,
  in which all reflections (from data, return-loss parameters, open ports, filter stop bands) add in phase, the pessimistic case, not the typical one (the app warns).
  Optional "ripple band" (off by default): those wires get random phases instead; the curve is then the power average
  |S_ij|² over 32 random phase sets (the expected value when the phases are unknown), and the shaded band is the min/max
  over those draws and the zero-length solution. The random phases are fixed (seeded), so the same setup always gives
  the same plot.

## 2. Line temperature of input lines

Reference: S. Krinner et al., "Engineering cryogenic setups for 100-qubit scale superconducting circuit systems",
EPJ Quantum Technol. 6, 2 (2019), Sec. 3.1. Each lossy element with power transmission |S21|² at physical temperature
T mixes in thermal photons:

  n_out = |S21|² · n_in + (1 − |S21|²) · n_BE(T, f),   n_BE = 1 / (exp(hf / k_B T) − 1)

starting from n_BE(300 K) at the top (or a source noise temperature you give). Result at the device: n and the
effective temperature T_eff = hf / (k_B ln(1 + 1/n)), at one frequency or across the sweep, with each stage's
contribution listed.

- Path: from the start port through the elements to the end port (`src/sim/lineTemp.ts`). τ of an element = |S_out,in|²
  of its model (capped at 1). Amplifiers: their gain is not treated as noise (warning shown); the formula is for passive lines.
- T of an element = the temperature of the stage it is anchored to (its stage in the diagram): `Stage.temperatureK` if set
  (setup inspector, *Temperature stages*, column *T (K)*; must be a number > 0), else read from the stage's temperature
  text ("~10 mK"; the empty field shows this value in grey), else 300 K with a warning.
  The source temperature (default: the start element's stage) can be changed in the panel. Planned: a per-element override
  for an attenuator that runs hotter than its plate (Yeh et al., J. Appl. Phys. 121, 224501 (2017), measured such heating).
- The panel lists photons at the end per origin (source, then each stage) at a chosen frequency (default 6 GHz).
- |S21|² comes from the same models as section 1 (attenuators, filters, Eccosorb, cables, connectors).
- *Assumed*: elements are matched (reflections ignored here); a reflective filter is treated like an absorber, which
  overestimates its noise contribution. Cables: half the loss at each end's temperature.

## 3. Added noise of an output chain (Friis)

Tab *Added noise*, same path as the line temperature (`src/sim/noise.ts`). Pick the start at the sample (or the
circulator / coupler port facing it) and the end at the RT output.

Each element i on the path has a power gain G_i = |S_out,in|² (from the same models as section 1) and an added noise
n_i in photons (quanta per second per hertz), referred to its own input:
- **Amplifier** (HEMT, RT amplifier, TWPA/JPA): from its parameters, in this order: *Added noise (photons)*, else
  *Noise temperature* T_N with n = k_B T_N / (h f), else *Noise figure* with T_N = 290 K · (10^(NF/10) − 1). The given value
  is **frequency independent** (constant photons, or constant T_N, so n ∝ 1/f). A unit with **measured noise data**
  (`measured.noiseFile`: T_N vs frequency, e.g. read from a test report's noise plot with Fill from PDF; format in
  `src/sim/noiseData.ts`) uses them instead, interpolated linearly, inside their frequency range; outside it the
  parameters above (else the nearest end value). An amplifier with none of them counts as noiseless, and the app warns.
- **Passive element or wire half** at physical temperature T: n_i = (1/G_i − 1) · n_BE(T, f), which is the line-temperature
  formula n_out = G n_in + (1 − G) n_BE(T) written as n_out = G (n_in + n_i).

The plot shows n_sys with the quantum limit 1/2 over its own frequency window ("plot from / to"), by default the band
(Band low / high) of the first HEMT on the path, else of another amplifier, else the whole sweep. Outside the amplifier
band the generic gain tapers off (and n_sys ∝ 1/f at low f for a constant T_N), which made a full-range plot unreadable.
The table and the CSV cover the whole sweep.

Referred to the input of the chain (H. T. Friis, "Noise figures of radio receivers", Proc. IRE 32, 419 (1944)):

  n_sys = Σ_i n_i / (G_1 ⋯ G_(i−1)),   T_sys = h f n_sys / k_B.

The convention n = k_B T / (h f) is the one in which a phase-preserving amplifier at the quantum limit has n = 1/2,
T_N = h f / (2 k_B) (Clerk et al., Rev. Mod. Phys. 82, 1155 (2010), Sec. V); the plot shows that limit. Vacuum
fluctuations at the input (the other 1/2) are not included in n_sys. The panel lists each element's gain, its own n_i,
its term referred to the input and its share at one frequency. Same assumptions as section 2: matched elements
(reflections ignored), each element at its stage temperature, half of each wire at each end's temperature.

## 4. S-parameters from datasheet PDFs (agent workflow)
For vector charts, Fill from PDF makes the file in the app (section 1, *Touchstone files made from datasheet charts*).
Otherwise an agent reads the PDFs attached to a part and converts S-parameter data to a Touchstone file attached to the part:
- **Numeric tables**: converted as printed. Header names the PDF, page and table.
- **Plots**: curves are digitised and marked **approximate** in the header ("digitised from <PDF>, p. N, Fig. M;
  estimated uncertainty ±x dB, ±y % in frequency"), and the part's notes get `[digitised]`. Only what is plotted is
  digitised (typically |S21|, |S11| in dB, no phase).
- A Touchstone file replaces the whole generic model of the element, so a parameter the PDF does not give (phase, S12
  of an isolator, …) is written with the generic model's value and marked `! assumed: generic` in the header, never
  with a made-up "measured-looking" value. Outside the file's frequency range the simulation holds the end values.
- Missing values are never invented. Vendor Touchstone files (often published separately) are the better source when
  available. Step-by-step rules for the agent: docs/AGENT-EDITING.md.
