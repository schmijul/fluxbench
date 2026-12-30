# Circuit simulation and model exchange

Open **Schematic** and select **RC low-pass**. With 1 kΩ and 100 nF, the −3 dB corner is 1.592 kHz. At that frequency a 1 V AC source produces about 707 mV at −45°. Select **Step response** and enter `100u` seconds for one time constant. The expected final voltage is 632 mV. Select **Sine or pulse** to drive one voltage or current source over time. **CSV** saves the visible trace.

## Analyses and independent checks

The browser uses modified nodal analysis and solves up to 32 idealized parts in a worker. Larger designs stay editable without launching the browser solver. For native simulation, install ngspice and run `npm start` from the repository root. Set `FLUXBENCH_NGSPICE` to the absolute executable path if needed. Open the printed local address and choose **Run with ngspice**. Choose **Cancel** to stop a job. Editing a design cancels a stale check. The server regenerates a bounded deck from the normalized schematic. No control statements, local file references or vendor code pass through this interface.

| Studio mode | Settings | Interpretation |
|---|---|---|
| `op` | Select **Operating point** | Compare net voltages. The browser table lists signed branch current, voltage and power. |
| `ac` | `start`, `stop` in Hz | Small signal at DC bias. Set independent signed AC amplitude for each V/I source (default 0); supply DC is not an excitation. No nonzero AC source means no AC analysis. CSV includes phase in degrees. |
| `noise` | `start`, `stop` in Hz | Output density in V/√Hz at 27 °C. Browser includes resistor thermal noise. Native mode includes semiconductor model noise and integrated RMS where available. It needs a nonzero independent source. |
| `step` | `duration` in seconds | Sources start from zero with empty storage. |
| `transient` | `source`, `waveform`, `frequency`, `duration` | Select `sine` or `pulse`. Peak equals source value, other sources stay at DC. Sine has zero offset. Pulse has 50% duty with rise and fall times each 1/16 period. Capture 0.01–32 periods. |
| `dc` | `source`, `low`, `high` in V or A | 101 points with other sources fixed. |
| `temp` | `ppm` in ppm/°C | −40 to +125 °C with common linear resistor drift relative to 27 °C. Native mode also changes semiconductor temperature. |
| `mc` | `hz`, `tolerance` in percent | 128 trials with independent uniform variations in R, L and C. Both solvers use seed 1234567. |
| `sensitivity` | `hz`, `tune` such as R1 | Vary a passive by ±5% in 1% steps. Estimate fractional AC output change per fractional component change at nominal. |
| `size` | `hz`, `tune`, `target` in V | Sample 0.01× to 100× nominal on a log grid. Refine the closest bracket and verify the AC magnitude within 1 ppm of the target. Narrow peaks can fall between samples. |
| `gpio` | See below | Browser only. Sampled analog and sketch interaction. |

The browser takes 512 backward Euler steps in time-domain modes. Mixed inductor/capacitor time-domain analysis is unsupported in the browser because this fixed grid can severely damp ringing; use local ngspice instead. Native transients use adaptive steps resampled at the same interval. A small difference is expected. Reduce the time span to check convergence and resolve fast edges. A fixed grid can miss glitches. Native comparisons display the maximum absolute difference in the plotted value over overlapping samples. The browser trace is interpolated on the plotted axis, logarithmic for frequency. Phase is available separately in the CSV. **Show browser result** restores the first trace.

Try **Voltage divider**, select **Size a component**, choose R1 and enter 2 V as the target. With a 5 V source and 10 kΩ lower resistor the suggested upper resistor is 15 kΩ. Choose **Apply value to R1** to change the design and view the new response. Before ordering parts, check available values, tolerance and power ratings.

## Large designs

1. Open **1,001 parts · Local**. This expands 500 two-resistor stages and a 1 V source. Select **Run with ngspice**. The expected midpoint at `n500` is 0.5 V.
2. Select sheet `X500` and change the first resistor to `2k`. Use **Project** to export or reopen the Studio project. Run again and check for 501/1001 V, approximately 500.5 mV.
3. **All sheets** returns to the complete design. Each page renders up to 32 parts. Choose any component in the selector to jump to it. Native analysis uses every page and sheet. CSV in operating-point mode saves native net voltages.
4. Use **Sheets and buses** under Component to move a device into a path like `XAMP/X1`. Connect the A terminals of `R1, R2, R3` to `data[2:0]` to assign `data_2`, `data_1`, `data_0` respectively. Reusing the same label connects a net across sheets. The editor shows expanded instances. Changing one leaves other instances intact.

Check **Connections** for shorted pins, missing ground, parallel ideal voltages, open nets or uncertain DC paths. A single terminal on a high-impedance input may be intentional. Diagnostics are connectivity checks. Each solver can still fail if a bias solution does not exist. The local adapter limits each ngspice invocation to 15 seconds and the full study to 45 seconds. A large design with many nonlinear stages or trials can reach these limits.

For automation, run from the repository root with `PYTHONPATH=python`. Use a saved Studio project or pass explicit settings.

```python
from fluxbench import run_circuit

cfg = dict(netlist="V1 in 0 1\nR1 in out 1k\nC1 out 0 100n",
           mode="transient", source="V1", probe="out",
           waveform="sine", frequency=1000, duration=0.003)
print(run_circuit(cfg)["points"][-1])
print(run_circuit(cfg, ngspice=True)["points"][-1])
```

## Feedback to an Arduino sketch

In Lab, add an Arduino and edit its sketch. Try this sampled inverter.

```cpp
void setup() {
  pinMode(7, OUTPUT);
  pinMode(6, INPUT);
}
void loop() {
  digitalWrite(7, !digitalRead(6));
  delay(1);
}
```

In **Schematic**, open **Voltage divider**, select **Lab GPIO drive**, and set duration to 0.512 s. Select V1 and output D7. Feed probe `out` to input D6 with falling threshold 1 V and rising threshold 2 V. With two 10 kΩ resistors the expected samples alternate between 2.5 V and 0 V.

The first Lab Arduino sketch drives a voltage source between 0 and its nominal value. Input starts LOW. Each analog sample updates the next interval’s digital input with hysteresis. With feedback enabled, reads of every other pin return LOW. The simulated pins omit real output impedance, input leakage and asynchronous timing. This uses the Lab sketch interpreter with a fixed sampling interval of duration / 512. In Python the corresponding options are `pin=7`, `feedback=6`, `lowThreshold=1`, `highThreshold=2`. Set `feedback=0` for one-way drive.

## Import and export

**Import netlist** detects SPICE and KiCad XML. Save a Studio project to retain analysis settings and placement. SPICE export writes the flattened circuit with an operating point request. **Bill of materials · CSV** groups component references by model revision and value. It includes simulation sources. Assign actual packages, ratings and order codes separately.

- **SPICE** accepts up to 2 MiB, 32,768 lines and 4,096 expanded components. Use 1–14 letters, numbers or underscores for nets. Net names are case insensitive. Ground is `0` or `GND`. Use `1meg` for one million and `1M` for one milli. Include a DC value for each independent source.
- **Subcircuits** support numeric parameters, mapping up to 32 pins, private nets and nested instances. Net `0` is global. The importer accepts eight levels and 4,096 instances. Functions, calculations, circular references and arbitrary directives are rejected.
- **KiCad XML** exchanges up to 4,096 parts in a 4 MiB connectivity netlist. A leading slash is removed from net labels and `data[2]` becomes `data_2`. For direct projects with original labels use [KiCad import](kicad.md). Studio XML requires explicit Fluxbench.Pins even on R/C/L/V/I. Those values use SI notation, where `1M` means one million. All other symbols need explicit model and pin fields and a numeric model parameter. DTDs, footprints, geometry and drawing data are outside this exchange.

### Device models and pin mapping

The selected component displays its model ID. Version 1 is the default for older projects. A different explicit revision fails validation. In KiCad use a `Fluxbench.Model` field with the ID below, and a `Fluxbench.Pins` field giving each pin's role in package order. For example, a regulator with input, common and output on pins 1, 2 and 3 uses `fb-u-1` and `cba`. XML export uses canonical pin order and retains the sheet path in `Fluxbench.Sheet`. Compare the mapping against the device datasheet before using real components.

| Device | Model | Terminal roles in a, b, c, d order | Value and assumptions |
|---|---|---|---|
| R, C, L | `fb-r-1`, `fb-c-1`, `fb-l-1` | From, to | Ω, F or H. Ideal storage and resistance |
| V, I | `fb-v-1`, `fb-i-1` | From, to | Signed V or A |
| D | `fb-d-1` | Anode, cathode | Voltage at 10 mA. Emission coefficient 2 |
| D | `fb-d-is-custom-1` | Anode, cathode | IS in A, emission coefficient N and series resistance RS in Ω |
| D | `fb-d-is-n1-1`, `fb-d-is-n2-1` | Anode, cathode | Saturation current IS in A; N=1 or 2, no series resistance or reverse breakdown |
| Q | `fb-q-pnp-1` | Collector, emitter, base | PNP forward gain, same ideal Ebers–Moll assumptions as NPN |
| M | `fb-m-pmos-1` | Drain, source, gate | PMOS threshold magnitude in V, KP default 0.01 A/V²; browser assumes Vds ≤ 0, no body diode |
| Q | `fb-q-1` | Collector, emitter, base | NPN forward gain. Saturation current 10 fA, reverse gain 1 |
| M | `fb-m-1` | Drain, source, gate | NMOS threshold in V. Square law, K = 10 mA/V². Browser assumes nonnegative drain-source voltage |
| E | `fb-e-1` | Output, common, positive input, negative input | Ideal differential gain |
| O | `fb-o-1` | Output, common, positive input, negative input | Op-amp gain. Soft ±10 V output limit, unlimited bandwidth, no supply current |
| U | `fb-u-1` | Output, common, input | Regulator output setpoint in V. Dropout 0.3 V. Input supplies the load. No current limit or quiescent load |

The Fluxbench input shortcuts `O1 out 0 in out 10k` and `U1 out 0 in 3.3` describe a follower and a regulator. SPICE export generates equivalent subcircuits. Only unchanged generated macros can be read back. D, Q and M use the generated model cards. These generic devices explain circuit behavior within the assumptions above. Use reviewed manufacturer models for part-specific validation.

Try importing this small hierarchical deck. Probe `out` and select **AC response**.

```spice
.subckt filter a b params: r=1k c=100n
R1 a b {r}
C1 b 0 {c}
.ends filter
V1 in 0 1 AC 1
X1 in out filter r=2k
.end
```

## Trusted vendor decks on the command line

Use this separate command only after reviewing the deck and every referenced model. **SPICE control statements can execute code and change files with your permissions.** This command runs local ngspice directly and provides no security isolation. The browser, project importer and Python bridge cannot select this execution path.

```sh
node scripts/circuit-vendor.mjs --trusted filter.cir > plots.json
```

Place the model libraries relative to the deck and include an analysis directive such as `.op` or `.ac`. The output contains `deckSha256` for the top-level file and a `plots` array with variable names, real values or complex pairs. Archive the referenced libraries and ngspice version separately for reproducibility. Use a top-level deck under 4 MiB and limit output to 32 MiB with at most one million values per plot. The process timeout is 30 seconds. Compatibility depends on your local ngspice build and model dialect.

Run the included numeric fixtures with `FLUXBENCH_NGSPICE=/path/to/ngspice node --test tests/studio/circuit*.mjs`.

For a local browser check, install Playwright with Chromium and Firefox, then run each command with `FLUXBENCH_NGSPICE` set. The test starts its own loopback server and exercises both desktop and mobile layouts.

```sh
python tests/browser/circuit_local.py --browser chromium
python tests/browser/circuit_local.py --browser firefox
```

### Numeric semiconductor model subset

Select the model in the component inspector. Legacy LED voltage-at-10 mA projects remain unchanged. PNP and PMOS report signed conventional currents. MOSFET KP is editable and exported in KiCad XML as `Fluxbench.KP` when nondefault.

Import a local netlist with explicit numeric `.model` cards. This intentionally supports only the following authored examples, not a general vendor library parser:

```spice
V1 supply 0 5
R1 supply out 1k
V2 gate 0 2
M1 out gate 0 0 sample W=1u L=1u
.model sample NMOS(LEVEL=1 KP=0.02 VTO=1)
.op
```

PMOS uses negative VTO on its imported SPICE card but a positive threshold magnitude in the editor. The body must be tied to the source, aspect ratio fixed at 1, and the only allowed MOS model parameters are LEVEL=1, KP and VTO. Diodes accept numerical IS, N from 1 to 4 (default 1), and RS from 0 to 1 MΩ (default 0). For example, `.model 1N4148 D(IS=2.52n N=1.752 RS=0.568)` describes a simplified DC model. For capacitance, breakdown and transit time, supply the complete card below. BJTs accept the fixed IS=1e-14, BR=1 and positive BF. Unsupported model parameters, arbitrary behavioral source code, directives such as `.include` and `.control`, duplicate names and malformed values are rejected rather than ignored. Native comparisons regenerate normalized decks; no raw imported model code executes. The simplified MOS models omit body diode, capacitance, channel-length modulation and package parasitics. The original named vendor part is not retained by normalizing a numeric model; this is not calibrated manufacturer fidelity.

### Full diode in local ngspice

The **Full diode (ngspice)** inspector defaults are the FluxBench 1N4148 simulation fixture v1. IS, N and RS come from the project’s existing DC example above. CJO, M, TT, BV and IBV are original simulation assumptions. No third-party model file or measurement is used. No separate vendor license applies. The project’s licensing decision remains open. FluxBench invokes the installed ngspice executable separately (Debian ngspice 44.2, BSD-3-Clause core, individual exceptions in `/usr/share/doc/ngspice/copyright`).

Paste or import this numeric circuit, then select **Run with ngspice**. The browser preview cannot model the junction charge or reverse breakdown and refuses this model. SPICE export preserves the eight values. The exported circuit does not contain analysis settings such as the temperature.

```spice
V1 in 0 5
R1 in out 1k
D1 out 0 1N4148
.model 1N4148 D(IS=2.52n N=1.752 RS=0.568 CJO=3p M=.4 TT=4n BV=100 IBV=100u)
.op
```

Set `temperature_c` in the Studio request or shared v2 circuit (−100 to 200 °C, default 27 °C). The Studio temperature sweep uses its own −40 to 125 °C range. Shared v2 uses the following part with anode `a` and cathode `b`. Studio normalized parts also include `"model": "fb-d-full-1"`.

```json
{"id":"D1","a":"out","b":"0","value":2.52e-9,"emission":1.752,"rs":0.568,"cjo":3e-12,"m":0.4,"tt":4e-9,"bv":100,"ibv":0.0001}
```

Use SI units. `value` is IS in amperes and `emission` is N. RS is in ohms, CJO in farads, TT in seconds, BV in volts and IBV in amperes. M is dimensionless. During shared transients, FluxBench puts RS in series with the junction and saves both junction node voltages for the next interval. This preserves the charge state during load changes and snapshot restore.

The simulator cross-check is `python3 -m unittest discover -s tests/python -p test_diode.py` with ngspice and Node installed. It exercises forward bias, leakage, breakdown and switching at −20, 27 and 85 °C. These are simulator comparisons only. The reverse-bias cases are simulation inputs and are unsuitable as lab instructions.

### AC source format v2
Independent voltage/current sources now have a separate signed numeric `ac` field (0 by default). SPICE cards support `DC <value> AC <magnitude> [0|180]`; other phases are unsupported. Saved legacy Studio projects with exactly one source and no AC fields retain its former signed excitation when opened; multi-source legacy projects require explicitly choosing excitation. Imported plain SPICE or KiCad sources without explicit AC fields remain zero. DC, transient drive and noise analysis do not use AC as bias.
