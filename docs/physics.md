# RF & PCB

Open **Tools → RF & PCB** in Studio. The four analyses run locally in a worker. Changing a field and leaving it starts a fresh calculation. **Project** keeps the settings and the selected KiCad route. Export numerical results as CSV or save a 50 Ω microstrip sweep as Touchstone for the Network analyzer.

## A load in the OFDM path

1. Start with **Harmonic balance** at 915 MHz. Open **Model parameters** and vary the quadratic and cubic coefficients. **Harmonic levels** reports peak voltage, phase and level relative to the fundamental.
2. Select **Envelope → Waveform → OFDM lab**. This uses the current OFDM settings and seed. Compare receiver EVM and bit errors with the bypass path. Set the shunt capacitance and cubic coefficient to zero to isolate resistive insertion loss.
3. Select **Thermal → Heat source → Harmonic balance** to use the load's average dissipated power. This power comes from the sinusoidal drive. Enter a separate power figure to model other losses.

### Harmonic balance

The model solves the periodic node voltage of a sinusoidal Thévenin source driving a parallel resistor, capacitor and memoryless current source. Units in the equation are SI.

```text
(vs - v)/Rs = C dv/dt + v/RL + g2 v² + g3 v³
```

A real Fourier basis includes DC and up to 15 harmonics. Damped Newton steps solve the projected current balance with an analytic Jacobian. **KCL residual** is the RMS remaining current over 256 time points, relative to RMS source short-circuit current. Increasing the order should reduce truncation error. THD uses orders 2 through the chosen maximum. Load power includes dissipation in the nonlinear element and excludes source resistance. The solver rejects parameter combinations that can produce negative incremental load conductance.

### Complex envelope

Only the fundamental component of cubic current is retained. The voltage phasor obeys

```text
C dV/dt + (1/Rs + 1/RL + jωC + 3g3|V|²/4) V = Vs/Rs
```

The solver starts at the steady phasor for the first input and uses implicit Euler, with bisection on squared magnitude. AM drive specifies the unmodulated carrier peak. OFDM drive specifies the RMS magnitude of the complex envelope over the full frame. **Residual EVM** is relative to the fitted complex gain. The receiver separately computes **RX EVM** after synchronization, channel estimation and equalization as configured in the OFDM lab.

The OFDM path applies the load before the configured digital front end and channel. Both paths use the same nominal reference amplitude and noise sequence, so insertion loss can lower SNR. The experiment uses up to 65,536 complex pairs and requires carrier frequency at least twice the baseband sample rate. The approximation omits quadratic current, wideband harmonic mixing and out-of-band spectral regrowth beyond the baseband sample rate. For strongly nonlinear stages, check the harmonic model separately.

## Microstrip

Enter trace width and length, the distance to the reference plane, substrate relative permittivity and copper thickness. **Find 50 Ω width** searches the supported geometry and updates the trace. The result is a starting point for stack-up review. Changing the loss tangent affects the estimated attenuation.

**Import KiCad tracks** accepts a local `.kicad_pcb` of up to 2 MB. Select a connected, open, unbranched path of straight segments on a single outer copper layer. The importer skips nets containing vias, arcs, internal routing, multiple disconnected paths or more than 16 contiguous width sections. It joins exact endpoints, orders from the lexicographically first terminal, combines equal widths and sums centreline lengths. Only the selected geometry and net label are saved. Review the reference plane and dielectric manually. The importer leaves out pads, bends, cutouts, zones and coupling. A route with width changes shows the first section's field and impedance. The network sweep cascades each section, retaining reflections.

The cross-section solver integrates dielectric flux on a graded two-dimensional mesh, with a 1 V strip, grounded plane, lateral symmetry and insulating truncation boundaries. Stored energies give capacitance per metre in the actual dielectric and in vacuum. Inductance follows from the vacuum line velocity. The sweep spans half to 1.5 times the carrier, with 101 complex samples. Copper thickness enters the DC and skin-loss estimates. Geometry assumes a zero-thickness strip and ideal return plane. The quasi-TEM model omits radiation, dispersion, surface roughness and return-conductor losses. Use a full-wave model for electrically large cross-sections or discontinuities.

## Thermal

The board is a 52 × 36 grid of through-thickness uniform cells. A centred square source dissipates constant power from time zero. An orthonormal cosine transform diagonalizes the finite-volume conduction operator with insulated edges and independent convection on each face. Modal exponential responses give the time history and temperature map. Junction temperature is the source-area average plus a static junction-to-board thermal drop. **Power limit** is the steady-state estimate at the selected junction limit.

Use measured effective in-plane conductivity, heat capacity, convection and junction resistance where possible. The model omits individual copper layers, vias, package thermal capacitance, temperature-dependent electrical parameters, airflow and radiation. A predicted margin is a screening result.

## Verification

Run the numerical fixtures from the repository root.

```sh
node --test tests/studio/physics*.mjs
FLUXBENCH_NGSPICE=/usr/bin/ngspice node --test tests/studio/physics-ngspice.test.mjs
```

The fixtures cover RC phasors and power, cubic balance, OFDM insertion loss, a near-50 Ω microstrip, width synthesis, passive KiCad cascades, Touchstone round trips and closed-form plate heating. With ngspice available, a separate fixed nonlinear transient compares all 256 load-voltage samples against the order-15 Fourier solution within 20 µV for the 915 MHz fixture. That tolerance applies to this fixture only.
