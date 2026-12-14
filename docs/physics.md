# RF & PCB

Open **Tools → RF & PCB** in Studio. Harmonic balance, envelope, microstrip and thermal analyses run in a browser worker. The separate 3D fields view requires Fluxbench Local and openEMS. Browser calculations update when you leave a field. **Project** keeps the settings and the selected KiCad route. Export numerical results as CSV or save a 50 Ω microstrip sweep as Touchstone for the Network analyzer.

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

Select **Two coupled loads** to add a series resistor between two nonlinear parallel R–C loads. The source feeds A and the output is measured at B. Both current balances are solved together. Load power includes the coupling resistor. Check the residual and raise harmonic order before using the losses in Thermal. The complex envelope model below remains a separate single-load experiment.

### Complex envelope

Only the fundamental component of cubic current is retained. The voltage phasor obeys

```text
C dV/dt + (1/Rs + 1/RL + jωC + 3g3|V|²/4) V = Vs/Rs
```

The solver starts at the steady phasor for the first input and uses implicit Euler, with bisection on squared magnitude. AM drive specifies the unmodulated carrier peak. OFDM drive specifies the RMS magnitude of the complex envelope over the full frame. **Residual EVM** is relative to the fitted complex gain. The receiver separately computes **RX EVM** after synchronization, channel estimation and equalization as configured in the OFDM lab.

The OFDM path applies the load before the configured digital front end and channel. Both paths use the same nominal reference amplitude and noise sequence, so insertion loss can lower SNR. The experiment uses up to 65,536 complex pairs and requires carrier frequency at least twice the baseband sample rate. The approximation omits quadratic current, wideband harmonic mixing and out-of-band spectral regrowth beyond the baseband sample rate. For strongly nonlinear stages, check the harmonic model separately.

For OFDM, the adjacent-band reading integrates both neighbouring channels relative to the occupied channel, before and after the load. The waveform must cover all three bands with a little headroom. Try an FFT of 256 with guard fraction 0.4 per edge. Fluxbench withholds this reading for FFT sizes above 4,096 or insufficient sampling bandwidth. Window leakage and finite frame length affect the reading. It is not a compliance measurement.

## Microstrip

Enter trace width and length, the distance to the reference plane, substrate relative permittivity and copper thickness. **Find 50 Ω width** searches the supported geometry and updates the trace. The result is a starting point for stack-up review. Changing the loss tangent affects the estimated attenuation.

**Import KiCad tracks** accepts a local `.kicad_pcb` of up to 2 MB. Select a connected, open, unbranched path of straight segments on a single outer copper layer. The importer skips nets containing vias, arcs, internal routing, multiple disconnected paths or more than 16 contiguous width sections. It joins exact endpoints, orders from the lexicographically first terminal, combines equal widths and sums centreline lengths. Only the selected geometry and net label are saved. Review the reference plane and dielectric manually. The importer leaves out pads, bends, cutouts, zones and coupling. A route with width changes shows the first section's field and impedance. The network sweep cascades each section, retaining reflections.

The cross-section solver integrates dielectric flux on a graded two-dimensional mesh, with a 1 V strip, grounded plane, lateral symmetry and insulating truncation boundaries. Stored energies give capacitance per metre in the actual dielectric and in vacuum. Inductance follows from the vacuum line velocity. The sweep spans half to 1.5 times the carrier, with 101 complex samples. Copper thickness enters the DC and skin-loss estimates. Geometry assumes a zero-thickness strip and ideal return plane. The quasi-TEM model omits radiation, dispersion, surface roughness and return-conductor losses. Use a full-wave model for electrically large cross-sections or discontinuities.

## 3D fields

1. Install the openEMS command-line solver (tested with Debian openEMS 0.0.35). Set `FLUXBENCH_OPENEMS` to its absolute path if needed before starting Fluxbench Local.
2. Select **3D fields**. Use the reference 24 × 12 mm board at 2,400 MHz, or choose **Import KiCad coupon**. Review the numbered endpoints and verify the continuous bottom return before running.
3. **Run openEMS** performs four time-domain solves. The two 50 Ω vertical lumped ports are driven separately on each grid. Export **Touchstone** or use **Save run** for the geometry, material, port definitions, mesh sizes, XML hashes, version, quality checks and complex frequency sweep. **Use in Network analyzer** replaces the current network. Then choose the network path in Signal.

The KiCad subset requires one rectangular Edge.Cuts graphic, F.Cu and B.Cu separated by one dielectric with known thickness and permittivity, one open trace on F.Cu with 1–32 horizontal or vertical segments, and up to 32 GND vias. Isolate a test coupon before import. An optional rectangular GND zone on B.Cu must cover the board outline. All other zones, pads, branches and arcs are unsupported. B.Cu is a continuous perfect conductor by assumption, including over any zone clearance. Mark both free endpoints with KiCad drawing text `PORT_1` and `PORT_2` to set orientation or review the automatic order shown in the preview. Thin perfect top metal, square PEC via posts and conductivity fixed at the centre frequency approximate the board. The dielectric extends to the absorbing side boundaries. There is no connector de-embedding or measured calibration.

At 101 frequencies from 0.8 to 1.2 times centre, the solver transforms voltage and current probes using their native time stamps, then solves S = B A⁻¹ for the two incident and outgoing wave matrices. Each mesh is limited to 350,000 grid points and 70,000 time steps. The energy stop criterion is 10⁻⁴. Export requires a maximum complex difference between meshes of 0.08, reciprocity error at most 0.03 and peak power ratio at most 1.05 (largest squared singular value). These are screening tolerances. Shorten the coupon or revise ports if the model fails.

## Thermal

The **Uniform plate** board is a 52 × 36 grid of through-thickness uniform cells. A centred square source dissipates constant power from time zero. An orthonormal cosine transform diagonalizes the finite-volume conduction operator with insulated edges and independent convection on each face. Modal exponential responses give the time history and temperature map. Junction temperature is the source-area average plus a static junction-to-board thermal drop. **Power limit** is the steady-state estimate at the selected junction limit.

Use measured effective in-plane conductivity, heat capacity, convection and junction resistance where possible. The model omits individual copper layers, vias, package thermal capacitance, temperature-dependent electrical parameters, airflow and radiation. A predicted margin is a screening result.

Select **Copper / core / copper** for two square sources, centred one-third and two-thirds along the top surface. The 18 × 12 × 3 finite-volume model uses two continuous equal-thickness copper sheets, insulated edges, convection on both faces and a separate dielectric core. Thermal via barrels under A add vertical conductance for a 0.30 mm drill and 25 µm plating. Copper patterns, cutouts, airflow and package thermal capacitance are omitted.

Choose manual losses or take dissipated watts from harmonic balance. The coupling resistor loss is split evenly. At constant current, each nominal power is multiplied by `1 + TCR × (Tjunction − Tambient)`, converting TCR from ppm/K. Set TCR to zero for fixed power. The solver eliminates the static junction drop analytically, includes both temperature-dependent source terms in the conduction matrix and iterates to convergence for every implicit time step and the steady state. Check the residual and steady-state margin. The feedback law changes the dissipated watts, without retuning the RF waveform.

## Verification

Run the numerical fixtures from the repository root.

```sh
node --test tests/studio/physics*.mjs
FLUXBENCH_NGSPICE=/usr/bin/ngspice node --test tests/studio/physics-ngspice.test.mjs
FLUXBENCH_OPENEMS=/usr/bin/openEMS node --test tests/studio/physics-3d.test.mjs
FLUXBENCH_OPENEMS=/usr/bin/openEMS python tests/browser/physics_local.py --native
```

The fixtures cover RC phasors and power, cubic balance, OFDM insertion loss, a near-50 Ω microstrip, width synthesis, passive KiCad cascades, Touchstone round trips and closed-form plate heating. With ngspice available, a separate fixed nonlinear transient compares all 256 load-voltage samples against the order-15 Fourier solution within 20 µV for the 915 MHz fixture. That tolerance applies to this fixture only.

The openEMS fixture also compares centre-frequency transmission against the quasi-TEM model within 0.05 in magnitude and 0.15 rad in phase. For a 1.6 to 2.4 mm width step, the centre-frequency limits relative to a quasi-TEM cascade are 0.12 in reflection magnitude, 0.08 in transmission magnitude and 0.2 rad in transmission phase. The coupled-load ngspice fixture compares both nodes. Without vias, steady temperature averages across the three planes must agree with the through-board resistance network within 10 µK. The multilayer tests check power balance, transient energy, the temperature law and runaway detection. Set both engine paths to include native references.
