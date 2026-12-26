# Studio and Workbench operation gaps

F-25 is **partial**. This is the operation inventory for the Studio and
Workbench sources at 06a78d9 plus shared project v2. A public CLI command
or Python call must perform the same operation on the same inputs to count.
A JavaScript helper, private HTTP route, Playwright click, hand-edited JSON
or a related calculation alone does not count. The middle column lists
the gaps. The right column distinguishes available computation from missing
interaction. Variants of a command with different slider values are grouped.
The standalone Robotics editor is outside this inventory.

## Studio

| Area | Operations without a public headless equivalent | Available separately |
| --- | --- | --- |
| Studio shell | Navigate, search and launch tools, restore a demo or reset the active tool, switch appearance, edit the workspace name, undo and redo across tools, open and save the complete live workspace, synchronize tabs, recover broken storage, export a recovery copy, clear local state and resolve workspace conflicts | Shared convert, inspect and run work in both interfaces |
| Live review | Start an invitation, copy an offer, join, return and apply an answer, connect, review incoming changes, accept or reject a snapshot, save or load tool state, stop sharing and end a session | No live review API |
| signal | Pin, compare, remove and reattach a run or RX reference, select a Lab probe on the drawing, interactively compare path variants, select plot, zoom, set marker, trigger on the next rising edge, export chart, BER theory and summary CSV, optimize backoff under constraints, inspect candidate rows and apply a candidate | OFDM, sweeps, pinned paths, Lab and S21 simulation, IQ export and capture comparison |
| stream | Open demo or multi-file recordings into the live player, switch or bypass Lab wiring, start, pause, single-step, set first sample, trigger, compare routes and stop replay, adjust spectrum, time, IQ and waterfall views, export selected on-screen ranges and download untouched source sidecars | IQ and SigMF read/write, alignment and stream processing |
| circuit | Add, select, place, rotate, duplicate, delete and connect parts, create or rename nets and buses, navigate hierarchy, edit sheet instances, pan, zoom and fit, import KiCad into the schematic, interactively import/export decks, export KiCad XML and circuit BOM CSV, assign models and pins, select AC source and probes in the drawing, compare solver traces, apply sizing results and export plot CSV | Saved DC, AC, noise, transient and supported study configurations via run_circuit |
| network | Add, remove, reorder and edit stages, attach files to multiport groups, map and terminate spare ports, fit the sweep to loaded files, navigate plots, move markers, synthesize a match at a marker, restore examples and export the Studio sweep CSV and generated Touchstone | Network sweeps, Touchstone loading and OFDM through S21 |
| flow | Create or clear a graph, add sources and blocks, select, connect, disconnect, move, configure and remove blocks, pan, zoom, fit, set probes, attach live files, restart and advance a running graph, export displayed CSV or CF32 windows | run_stream evaluates supplied nodes and sources |
| instruments | Generate arbitrary instrument traces and tables, operate the oscilloscope, trigger, pin and compare, step through edges, change zoom and cursor, run the spectrum and phase noise analyzers, apply masks and offsets, calculate adjacent-channel levels, open and decode UART, SPI or I²C CSV, switch examples, inspect synchronized FPGA and SCPI event timelines and export traces, events and plot CSV | Instrument acquisition and timeline file generation |
| radio | Switch generated and captured lanes interactively, save a multi-cycle session report, switch cycles, inspect frame grids, click resource elements, decode and export the selected payload and displayed lane, open, play and save session traces, navigate session events and cancel a live session from the view | run_radio for configured frames and run_5g_session for the local backend |
| physics | Import and select KiCad tracks, turn a route into an editable line, solve for 50 ohm width, run board impedance, straight and routed line, thermal plate, layered board, nonlinear harmonic, envelope and electrothermal analyses, compare mesh and coupling plots and export their CSV or Touchstone | Local openEMS job submission through run_job |
| arrays | Run the complete array workspace, select or reuse a Studio waveform, compare array response, inspect beam, MIMO and predistortion plots and export the combined result | Steering vectors, beamforming, MIMO and predistortion functions |
| receiver | Select example or Studio signal, train the browser equalizer and compare per epoch, import weights and IQ into the view, test the saved setup without training, inspect loss curves and export the editor model JSON | Evaluate supplied models and export ONNX |
| hardware | Add, edit and remove custom radios and kit items, transfer OFDM bandwidth, choose a lowest-cost kit, check RX recordings against the planner, apply observations, import or clear RX profiles, transfer RX conditions, inspect measured evidence, calculate host payload, generate the planner HTML and BOM CSV | compare_hardware checks declared limits |

## Workbench

| Area | Operations without a public headless equivalent | Available separately |
| --- | --- | --- |
| Workbench | Open the project chooser, choose blank, guided and example projects, import into the live bench, save the live bench, dismiss guidance, launch linked Studio or Robotics views, open help, toggle library, search parts, place, move, rename, rotate, duplicate and delete components, edit properties, connect or detach pins, route or remove wires, switch perspective, zoom, fit, undo, redo, switch views, fold panels, export wiring SVG and cable CSV | Existing project inputs and shared conversion |
| Measurements | Select a physical measurement target, probe or move along a wire, pin a baseline, inspect deltas, clear a pin, add, edit or remove a cable model, inspect directional path geometry, switch probe plots and receiver readouts | Wired DC, RF power, named free-space probes and RF IQ simulation |
| Code and controls | Choose a board, edit and upload a sketch to a running workspace, start and stop interactive execution, operate live sensor and button controls, open and clear the serial console, connect the guided LED ground, probe D13 in the guide, load and run the live Uno firmware example | Timed digital project steps, compiled SIL and GPIO tests |
| Breadboard | Open the guided demo, navigate wiring hints, highlight a contact group, move the visible jumper and restore the visual lesson state | Press, release, move ground and read electrical state via run_breadboard |
| RF link | Choose link presets, change live controls, load a custom SC16 file, reset or download the example, select rate, cutoff and gain, run file replay and inspect the waveform display | run_rf_link and RF IQ processing |
| IQ bench | Choose TX and source, load bundled or local streams, type IQ pairs, compose an OFDM text packet, add and edit tones, generate the demo, start, pause and stop live streaming, retry UHD discovery, launch the stock UHD observation from the bench, select wire and A/B traces, change scale, FFT and window, adjust sample range, mark a reference, inspect decoded packet or carrier and export the selected SC16 interval | run_rf_iq_project, batch IQ and recording I/O |
| FPGA | Load the FIR demo into the bench, edit HDL and clock, choose target, top, reset cycles, tail and GPIO, import source and IQ into components, manage browser consent, abort a live build, inspect diagnostics, probe a wire or GPIO, scrub waveform cycles, and apply a selected cycle back to Workbench | Trusted HDL run, verification, vector export, HDLStream and IQ processing |

To retire a gap, add a CLI or Python equivalence test for the operation,
including observable errors and exported artifacts. Keep F-25 partial until
every row has been resolved. Recheck dynamically generated labels and context
menus whenever a tool changes.

## Source index for the audit

These identifiers link each fixed control to the rows above. They include
both covered and open operations. Revisit the rows before updating this
index. Dynamically rendered controls are grouped by their module above.

### dist/index.html

`suiteTheme` `suitePanel` `help` `projectMenu` `save` `run` `labUndo` `labRedo` `viewBench` `viewBreadboard` `viewRfLink` `viewCode` `viewFpga` `libraryToggle` `tryBreadboard` `blankExamples` `dismissBlankGuide` `probeBlinkPin` `connectBlinkGround` `iqStart` `iqPause` `iqStop` `iqSourceTx` `iqSourceRate` `iqSourceFile` `iqUseBundled` `iqMessage` `iqMessageApply` `iqPairsText` `iqPairsApply` `iqToneLength` `iqToneAdd` `iqToneDemo` `iqTonesApply` `iqStockUhdRetry` `iqStockUhdRun` `perspective` `minus` `plus` `fit` `measurementPin` `measurementClear` `measurementCableModel` `iqProbeClose` `iqCableModel` `iqTime` `iqSpectrum` `iqExportSc16` `iqFftSize` `iqWindow` `board` `upload` `code` `openBreadboardDemo` `measurementTarget` `measurementPosition` `fold` `dismissProject` `loadUnoFirmwareExample` `loadBlinkExample` `loadButtonLedExample` `loadFirExample` `loadRfExample` `loadSensorExample` `loadIqProbeExample` `loadAirPathExample` `newBlankProject` `importProject` `projectFile` `exportProject` `exportWiringSvg` `exportCableCsv` `lengthM` `lossPerM` `removeCableModel` `dismiss`

### dist/studio.html

`tools` `undo` `redo` `project` `reviewBadge` `name` `export` `import` `sharedFile` `sharedAction` `sharedExecute` `example` `pick` `theme` `reviewOpen` `reset` `reviewClose` `reviewInvite` `reviewOutput` `reviewCopy` `reviewInput` `reviewJoin` `reviewConnect` `reviewSave` `reviewLoad` `reviewFile` `reviewApply` `reviewEnd`

### dist/rf-link/experiment.html

`uhdOpen` `uhdFile` `uhdRate` `uhdCutoff` `uhdGain` `uhdRun` `uhdReset` `uhdDownload` `rfLinkPreset` `rfLinkSend` `rf-payload` `rf-txDbm` `rf-ampGainDb` `rf-filterCutoffHz` `rf-attenuationDb` `rf-returnAttenuationDb` `rf-frequencyOffsetHz` `rf-seed`

### dist/breadboard/experiment.html

`moveGround`
