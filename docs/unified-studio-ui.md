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
