# Robotics Studio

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
