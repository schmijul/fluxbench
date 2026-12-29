# Robotics Studio

The browser line follower is an educational demo. For rigid-body simulation in shared projects, see the [MuJoCo engine](engine-mujoco.md).

Serve `dist` over HTTP (for example `python3 -m http.server 8000 --directory dist`) and open `/robotics/`. Play or scrub the 3D tabletop replay and export the same data the browser is rendering. Weak battery increases internal resistance; disconnecting the left sensor forces its reading to zero. Carpet increases drag, and a heavy payload increases effective rotor inertia. These are behavioral presets, not measured hardware.

The dependency-free `dist/robotics/model.mjs` exports `createSimulation({fault, surface, payload, controller})` and `runScenario({steps, ...options})`. The latter returns `{frames,traces}`. Every 10,000 µs, a controller receives a copy of the preceding frame (the starting state on the first step), and returns signed `{left,right}` duties. Positive duties drive forwards. Position is in metres, heading in radians (CCW), sensor reflection in [0,1], current in amperes. Waveform traces have `timeUs, source, quantity, unit, value`. Reset creates a new run; animation timing does not affect its physics.

The default line follower is behavioral, not compiled Arduino firmware. Power is a simplified averaged DC motor plus resistive battery model; no switching spikes, chassis collision, motor driver cutoff, brownout/reset, or individual components' datasheet fidelity are implied.

## Checks

- `node --test tests/robotics/scenario.test.mjs`
- `python tests/robotics/browser.py` with Playwright/Chromium installed (optional `CHROMIUM_BIN` override).

## Development notes

Built a separate scene and stepped plant to avoid tying simulation to frames. Nominal, weak battery and disconnected sensor runs diverge measurably; added surface and payload presets. Browser checks cover desktop and phone width, file load, scene code without page errors, changed supply, playback and trace export; headless tests cover deterministic replay, event contract and preset effects. The environment's system Chromium wrapper lacked its actual binary; the smoke was rerun successfully using an already installed Chromium binary.

## Rendering and part inspection

The WebGL viewport offers Realistic materials, Technical, and Studio inspection. Studio inspection hides only the course markings and grid; the plant, sensor readings, trace and controls remain the same. Use the other modes to see the actual course. The geometry includes representative fasteners, board supports, power terminals, sensor bracket and a passive caster. These are illustrative meshes, not a mechanical CAD model, verified wiring diagram or extra simulated contacts. Click an assembly or use the keyboard-accessible part selector to inspect the existing simulated values. A projected fallback remains available without WebGL.

### Orthographic assembly reference

Choose **3-view drawing** in the inspector to create a depth-tested top/front/side sheet from a clone of the actual displayed 3D assembly. The views share one orthographic display scale; the bounding-envelope dimensions are derived in millimetres from the real model geometry and its part transforms, not from separately entered dimensions. Camera and world pose are not part of the assembly dimensions. Select Save PNG to export the drawing. The original plant state and trace remain unchanged, and the drawing option is disabled in the projected fallback. This is a representative assembly reference, not a fabrication or tolerance drawing, full hidden-line algorithm, or a CAD export.

### Assembly layout editor (design only)

Select **Edit layout** to pause the fixed behavioral model and enter a neutral-pose workbench. Click and drag a battery, controller, driver, sensor or motor assembly on the X/Z plane; drag empty space to orbit. Numerical X, Y (height), Z and yaw are offsets from each stock component's pivot, in mm/degrees; positive yaw uses the Three.js Y axis convention. With snap enabled the offsets round to 5 mm and yaw to 15°. Reset one part or the layout; local browser storage preserves the design and **Save JSON / Open saved layout** provide a versioned portable layout. Import rejects unknown/missing part IDs and nonfinite, out-of-range or excess-precision poses (one decimal place). X/Z are bounded at ±200 mm, Y at ±100 mm, yaw at ±180 degrees. A design layout is not a physical or electrical simulation. Cables are deliberately hidden when editing, and unchanged chassis mounting hardware may not match the edited parts. No collision, mounting, cable or dynamics validation is performed. Exported 3-view references reflect the edited visible mesh positions, not the original simulation. **Back to simulation** returns the stock geometry and the same simulation trace; edited positions never drive the plant. WebGL is required; the projected fallback retains its fixed simulation.

### Custom design project

Choose **Build project** to open a separate, initially empty workbench. The catalog contains seven reusable illustrative stock assemblies (chassis, Uno, motor driver, battery, sensor, left and right motor/wheel units). Add multiple instances, drag on the horizontal X/Z plane, or enter absolute X/Y/Z offsets in millimetres and yaw in degrees. Part origins are the centres of their footprints at their model bottoms; optional snap uses 5 mm / 15°. Auto placement finds a free insertion slot heuristically, not via a collision solver. Remove individual instances, or confirm **Clear project** to empty it. The separate `fluxbench-robot-design-v1` JSON supports at most 32 components with unique instance IDs and validated finite bounded poses; save/import and local browser persistence are independent of stock assembly layout JSON.

The drawing exports the actual composed mesh geometry, with a common orthographic scale, and is unavailable while empty. This mode is visual only: fit, mounting, wiring, physics, and real hardware dimensions are not validated. Switching back to simulation restores the separate fixed line-following example and original telemetry. No generic robot simulation is implied.
