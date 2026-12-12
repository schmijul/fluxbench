# Circuit simulation and model exchange

Open **Schematic** and select **RC low-pass**. With 1 kΩ and 100 nF, the −3 dB corner is 1.592 kHz. At that frequency a 1 V AC source produces about 707 mV at −45°. Select **Step response** and enter `100u` seconds for one time constant. The expected final voltage is 632 mV. Select **Sine or pulse** to drive one voltage or current source over time. **CSV** saves the visible trace.

## Analyses and independent checks

The browser uses modified nodal analysis and solves up to 32 idealized parts in a worker. For a second solver, install ngspice and run `npm start` from the repository root. Set `FLUXBENCH_NGSPICE` to the absolute executable path if needed. Open the printed local address and choose **Run with ngspice** or **Check DC with ngspice**. The server regenerates a bounded deck from the normalized schematic. No control statements, local file references or vendor code pass through this interface.

| Studio mode | Settings | Interpretation |
|---|---|---|
| `op` | Select **Operating point** | Compare net voltages. The browser table lists signed branch current, voltage and power. |
| `ac` | `start`, `stop` in Hz | Small signal at DC bias. Every independent source uses its signed DC value as AC amplitude. CSV includes phase in degrees. |
| `noise` | `start`, `stop` in Hz | Output density in V/√Hz at 27 °C. Browser includes resistor thermal noise. Native mode includes semiconductor model noise and integrated RMS where available. It needs a nonzero independent source. |
| `step` | `duration` in seconds | Sources start from zero with empty storage. |
| `transient` | `source`, `waveform`, `frequency`, `duration` | Select `sine` or `pulse`. Peak equals source value, other sources stay at DC. Sine has zero offset. Pulse has 50% duty with rise and fall times each 1/16 period. Capture 0.01–32 periods. |
| `dc` | `source`, `low`, `high` in V or A | 101 points with other sources fixed. |
| `temp` | `ppm` in ppm/°C | −40 to +125 °C with common linear resistor drift relative to 27 °C. Native mode also changes semiconductor temperature. |
| `mc` | `hz`, `tolerance` in percent | Browser only. 128 seeded trials with independent uniform variations in R, L and C. |
| `gpio` | See below | Browser only. Sampled analog and sketch interaction. |

The browser takes 512 backward Euler steps in time-domain modes. Native transients use adaptive steps resampled at the same interval. A small difference is expected. Reduce the time span to check convergence and resolve fast edges. A fixed grid can miss glitches. Native comparisons display the maximum absolute difference in the plotted value over overlapping samples. The browser trace is interpolated on the plotted axis, logarithmic for frequency. Phase is available separately in the CSV. **Show browser result** restores the first trace.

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

**Import netlist** detects SPICE and KiCad XML. Save a Studio project to retain analysis settings and placement. SPICE export writes the flattened circuit with an operating point request.

- **SPICE** accepts up to 16 KiB, named nets, R/L/C, independent DC sources, ideal voltage-controlled gain and the generated Fluxbench diode, NPN and NMOS models. `1M` means one milli. Use `1meg` for one million.
- **Subcircuits** support numeric parameters, pin mapping, private nets and nested instances. Net `0` is global. The importer flattens up to eight levels, 64 instances and 32 resulting components. Functions, calculations, circular references and arbitrary directives are rejected.
- **KiCad XML** exchanges two-pin R/C/L/V/I connectivity with pins 1 and 2. Label ground `GND` or `0`. Use unique net labels up to 14 letters, numbers or underscores. Labels become lowercase and a leading slash is removed. Values use SI prefixes, including `1M` for one million. The 256 KiB XML subset excludes DTDs. Symbol libraries, footprints, board geometry and schematic drawing data are outside this connectivity exchange.

Try importing this small hierarchical deck. Probe `out` and select **AC response**.

```spice
.subckt filter a b params: r=1k c=100n
R1 a b {r}
C1 b 0 {c}
.ends filter
V1 in 0 1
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
