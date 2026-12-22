# Unified studio UI prototype

This feature branch applies the agreed suite direction to the real FluxBench views, rather than putting an image or mock dashboard on top of them.

- Electronics and RF use the same editable Workbench project. The RF studio selector preserves the project and exposes the existing RF Link analysis as a secondary view. Examples remain opt-in.
- The Electronics/RF Workbench and Robotics share a navigation shell, neutral technical grid, blue controls, persistent light/dark theme and left/right inspector placement. The Robotics inspector can also be hidden. The older specialist Schematic and Signal pages are still linked.
- New visible geometry for the ideal resistor, capacitor and DC voltage source fixes the shadow-only components in the wired divider. The physical drawings are illustrative; electrical behavior still comes from the existing circuit analysis.
- The line follower uses the existing behavioral plant and controller, with real calculated telemetry and encoder-driven wheel rotation. Close-up, Track and Top camera modes, scenario, surface, payload, time scrub, replay and trace export work with the existing model. The same Arduino model is reused on the close-up robot.

## Explicit scope limits

This is a UI prototype, not a CAD system. No new arbitrary robot assembly editor, automatically dimensioned engineering drawings, shared 3D assembly/electrical netlist, solved cable routing, hardware calibration, or live compiled-firmware simulation has been implemented. Top view is a visualization, not a manufacturing drawing. Parameters reflect the current behavioral model or imported replay; they are not physical measurements. The visual cable paths are illustrative. Full panel docking/resizing and shared project state across Robotics and Electronics are follow-up work. The RF selector uses the real Workbench and does not create an extra project.

## Local verification

Use `npm test`, `python tests/browser/suite.py --browser chromium` (or `firefox`), and the existing offline-browser tests. The new browser test checks studio selection, retention of the wired divider, measured 2.500 V, persistent theme and inspector placement, real scenario voltage change, trace export, and mobile overflow.

## WebGL robotics workbench (follow-up)

The Robotics viewport now uses a real, local WebGL scene powered by pinned Three.js 0.180.0 (MIT; license shipped with the reproducible local bundle). Every visible major robot part is a mesh: slotted plates with extruded screw holes, screws and standoffs, cylindrical tires with tread and hubs, motor assemblies, Uno-style PCB and connectors, motor-driver PCB, battery, sensor board and curved visual cable tubes. The same simulation still supplies position, heading, wheel encoder counts and fault state. Orbit, zoom, reset, track and top cameras work directly in the browser. The previous projection remains an explicitly labeled fallback when WebGL is unavailable. This is a representative assembly, not validated mechanical CAD; cable curves are illustrative and not an electrical netlist. Rebuild the vendored renderer from the locked dependency with `npm ci && npm run robotics:vendor`. Static Pages and local SDK require no network to load Robotics.

## Material and inspection follow-up

Robotics now has two rendering styles: realistic physically based material finish (including a procedural brushed-metal roughness/bump texture and rubber grain), and Technical matte rendering. Both use the same true 3D meshes and simulation. The scene uses raycasting for direct mouse/touch selection of individually grouped assemblies: chassis, battery, motor/wheel pairs, controller, motor driver, sensor and cable harness. Selected parts receive a blue edge highlight; the inspector presents the current frame values for that component. Dropdown selection is equivalent and keyboard-accessible. Dragging or orbiting does not select a part. Selection does not alter physics. The harness is specifically labeled as visual only, not a validated electrical connection. The Uno mesh is illustrative while the live model uses behavioral control.

For an offline interactive Robotics-only preview, run `node scripts/build-robotics-preview.mjs FluxBench-Robotics.html` after installing the pinned build dependencies. It embeds the actual Robotics UI, renderer, physics, and styles; it is not a screenshot, and needs no server or network. The full suite remains in the normal `dist/` entry point.
