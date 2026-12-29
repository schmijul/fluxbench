# Studio and Workbench operation gaps

F-25 covers computation, import, export and checks. Viewing actions such as
zoom, pan and navigation are out of scope.

F-25 is **partial**. This is the operation inventory for the Studio and
Workbench sources through shared project v3. A public CLI command
or Python call must perform the same operation on the same inputs to count.
A JavaScript helper, private HTTP route, Playwright click, hand-edited JSON
or a related calculation alone does not count. The middle column lists
the gaps. The right column distinguishes available computation from missing
operations. Variants of a command with different slider values are grouped.
The standalone Robotics editor is outside this inventory.

## Studio

| Area | Operations without a public headless equivalent | Available separately |
| --- | --- | --- |
| Studio shell | Save and restore all live tool states together, export a recovery copy and resolve conflicting snapshots. | Shared convert, inspect and run work in both interfaces |
| Live review | Import and export a complete review snapshot. | No live review API |
| signal | Compare saved RX references and path variants, trigger on an edge, export chart, BER theory and summary CSV, optimize backoff under constraints and apply a candidate. | OFDM, sweeps, pinned paths, Lab and S21 simulation, IQ export and capture comparison |
| stream | Import a multi-file player session, route or bypass Lab wiring, replay from a trigger or selected sample, export selected ranges with untouched source sidecars. | IQ and SigMF read/write, alignment and stream processing |
| circuit | Import KiCad into the schematic, import and export decks, export KiCad XML and circuit BOM CSV, map models and pins, compare traces, apply sizing results and export plot CSV. | Saved DC, AC, noise, transient and supported study configurations via run_circuit |
| network | Bind files to multiport groups, map and terminate spare ports, derive a sweep from files, synthesize a match at a selected frequency and export sweep CSV and generated Touchstone. | Network sweeps, Touchstone loading and OFDM through S21 |
| flow | Import live files into graph sources, restart and advance a persistent graph and export the selected CSV or CF32 window. | run_stream evaluates supplied nodes and sources |
| instruments | Generate instrument traces and tables, trigger and compare acquisitions, run spectrum and phase noise analyses, apply masks and offsets, calculate adjacent-channel levels, decode UART, SPI and I²C CSV and export synchronized traces, events and plot CSV. | Instrument acquisition and timeline file generation |
| radio | Save multi-cycle session reports, decode and export selected resources, payloads and lanes, import and export session traces and cancel an active session. | run_radio for configured frames and run_5g_session for the local backend |
| physics | Import KiCad tracks and convert to lines, solve for 50 ohm width, run board impedance, straight and routed line, thermal plate, layered board, nonlinear harmonic, envelope and electrothermal analyses and export CSV or Touchstone. | Local openEMS job submission through run_job |
| arrays | Run the complete saved array analysis with a Studio waveform and export combined beam, MIMO and predistortion results. | Steering vectors, beamforming, MIMO and predistortion functions |
| receiver | Import weights and IQ into training, train the browser equalizer and export the editor model JSON. | Evaluate supplied models and export ONNX |
| hardware | Choose the lowest-cost kit, validate recordings against the planner, apply observations, import RX profiles and conditions, calculate host payload and generate planner HTML and BOM CSV. | compare_hardware checks declared limits |

## Workbench

| Area | Operations without a public headless equivalent | Available separately |
| --- | --- | --- |
| Workbench | Import and save the complete live bench, export wiring SVG and cable CSV. | Existing project inputs and shared conversion |
| Measurements | Compute baseline deltas at a selected point along a wire with cable models. | Wired DC, RF power, named free-space probes and RF IQ simulation |
| Code and controls | Upload a sketch in a live simulation, feed live controls and capture the serial console. | Timed digital project steps, compiled SIL and GPIO tests |
| Breadboard | No known computation or file gap for the guided circuit. | Press, release, move ground and read electrical state via run_breadboard |
| RF link | Import and replay a custom SC16 file with the same controls and export the demo. | run_rf_link and RF IQ processing |
| IQ bench | Import live IQ sources, compose an OFDM text packet, generate editable tone sets, run stock UHD discovery and observation, compare traces and export the selected SC16 interval. | run_rf_iq_project, batch IQ and recording I/O |
| FPGA | Import source and IQ into live bench components, abort a live build and apply a selected cycle back to Workbench. | Trusted HDL run, verification, vector export, HDLStream and IQ processing |

To retire a gap, add a CLI or Python equivalence test for the operation,
including observable errors and exported artifacts. Keep F-25 partial until
every in-scope gap has been resolved. Recheck dynamically generated labels and context
menus whenever a tool changes.

## Source index for the audit

These identifiers index the source controls, including presentation-only
actions excluded from the parity decision. Revisit the rows before updating this
index. Dynamically rendered controls are grouped by their module above.

### dist/index.html

`suiteTheme` `suitePanel` `help` `projectMenu` `save` `run` `labUndo` `labRedo` `viewBench` `viewBreadboard` `viewRfLink` `viewCode` `viewFpga` `libraryToggle` `tryBreadboard` `blankExamples` `dismissBlankGuide` `probeBlinkPin` `connectBlinkGround` `iqStart` `iqPause` `iqStop` `iqSourceTx` `iqSourceRate` `iqSourceFile` `iqUseBundled` `iqMessage` `iqMessageApply` `iqPairsText` `iqPairsApply` `iqToneLength` `iqToneAdd` `iqToneDemo` `iqTonesApply` `iqStockUhdRetry` `iqStockUhdRun` `perspective` `minus` `plus` `fit` `measurementPin` `measurementClear` `measurementCableModel` `iqProbeClose` `iqCableModel` `iqTime` `iqSpectrum` `iqExportSc16` `iqFftSize` `iqWindow` `board` `upload` `code` `openBreadboardDemo` `measurementTarget` `measurementPosition` `fold` `dismissProject` `loadUnoFirmwareExample` `loadBlinkExample` `loadButtonLedExample` `loadFirExample` `loadRfExample` `loadSensorExample` `loadIqProbeExample` `loadAirPathExample` `newBlankProject` `importProject` `projectFile` `exportProject` `exportWiringSvg` `exportCableCsv` `lengthM` `lossPerM` `removeCableModel` `dismiss`

### dist/studio.html

`tools` `undo` `redo` `project` `reviewBadge` `name` `export` `import` `sharedFile` `sharedAction` `sharedExecute` `example` `pick` `theme` `reviewOpen` `reset` `reviewClose` `reviewInvite` `reviewOutput` `reviewCopy` `reviewInput` `reviewJoin` `reviewConnect` `reviewSave` `reviewLoad` `reviewFile` `reviewApply` `reviewEnd`

### dist/rf-link/experiment.html

`uhdOpen` `uhdFile` `uhdRate` `uhdCutoff` `uhdGain` `uhdRun` `uhdReset` `uhdDownload` `rfLinkPreset` `rfLinkSend` `rf-payload` `rf-txDbm` `rf-ampGainDb` `rf-filterCutoffHz` `rf-attenuationDb` `rf-returnAttenuationDb` `rf-frequencyOffsetHz` `rf-seed`

### dist/breadboard/experiment.html

`moveGround`
