# Test Uno firmware with B200mini GPIO

The software-in-the-loop (SIL) backend compiles an Arduino Uno sketch, runs the ATmega328P HEX image in avr8js, and connects it to a Python or C++ host through a simulated B200mini GPIO bank. Load an example project in the browser to inspect its wiring. Run the compiled firmware test from the terminal.

## Handshake wiring

The `uno-r3-b200mini-gpio-v1` profile checks a request and acknowledgment.

| Net | B200mini 3.3 V side | Level shifter path | Uno 5 V side | Direction |
| --- | --- | --- | --- | --- |
| Request | `FP0.0` | `LV1` to `HV1` | `D2` | B200mini to Uno |
| Acknowledge | `FP0.1` | `HV2` to `LV2` | `D7` | Uno to B200mini |
| Reference | `GND` | `GND` | `GND` | Common ground |

Place a 3.3 V/5 V level shifter between the boards and connect all three grounds. The profile checks the four signal wires, common ground and the shifter’s 3.3 V LV and 5 V HV settings. Attach one wire to each handshake pin.

The host drives `FP0.0` HIGH and polls `FP0.1` for the acknowledgment for 2,000 microseconds of virtual time. The fault fixture drives Uno `D6` while the acknowledgment wire is on `D7`.

Host acknowledgment and timed pin checks are separate. If the host exits successfully before a timed check, the Uno can continue with the host's final GPIO direction and levels held fixed. The continuation targets only requested check times at or before the handshake deadline and within 2 ms of host exit. Completing an AVR instruction can take the clock slightly past that target. Reports record the actual `hostEndCycles` and `simulatedThroughCycles`, independent of the last pin transition. Checks beyond the simulated horizon are marked `unchecked`. They fail the run without counting as an observed mismatch in an expected-failure verification case.

When Uno `D7` stops driving the ACK line, its trace records `null` rather than a driven LOW. The manual `FP0.1` input reads LOW in this case, and its trace does too. This is the existing digital readback rule, not a physical pull-up model.

## Install and run

Use a non-root Linux account with functioning user namespaces, bubblewrap,
prlimit and system Python. Install Arduino CLI 1.3.1 first. Run these commands from the repository root.

```sh
npm ci --ignore-scripts --prefix native/sil
arduino-cli core update-index
arduino-cli core install arduino:avr@1.8.6
```

The [tool manifest](../native/sil/tools-manifest.json) pins Arduino CLI 1.3.1, Arduino AVR core 1.8.6 and avr8js 0.21.1. The target is `arduino:avr:uno` at 16 MHz. Python 3.10 or later runs the Python fixture. A compiler with C++17 support builds the C++ fixture.

```sh
node cli/fluxbench.mjs run examples/gpio/uno-b200mini-good.fluxbench.json --backend sil
node cli/fluxbench.mjs run examples/gpio/uno-b200mini-good-cpp.fluxbench.json --backend sil
node cli/fluxbench.mjs run examples/gpio/uno-b200mini-wrong-pin.fluxbench.json --backend sil
```

The Python and C++ examples exit 0 with `SIL · PASSED` and produce the same GPIO trace. The wrong-pin example exits 1 with the first mismatch on `usrp.pin.FP0.1`. Missing tools, invalid wiring, compilation failures and protocol errors exit 2. Run reports and traces are written under `.fluxbench/runs/`. Completed firmware runs include the HEX artifact, source and artifact digests, board profile and tool versions.

Set the integration flag to exercise the real toolchain in the test suite.

```sh
FLUXBENCH_RUN_SIL_INTEGRATION=1 node --test tests/sil/*.test.mjs
```

The default test run exercises GPIO and wiring validation and reports the native compilation tests as skipped.

## Isolation and limits

The runner requires a successful sandbox self-test before inspecting the CLI,
compiling firmware or executing a reference host. It binds the installed CLI,
public indexes, AVR 1.8.6 and Arduino tool packages read-only. Use the standard
`~/.arduino15` installation or set `ARDUINO_DIRECTORIES_DATA` to its absolute
path. Set `FLUXBENCH_ARDUINO_CLI` to select an installed executable. Neither
setting is taken from a project. No project tree, sketchbook, user configuration
or external libraries are mounted. A selected file stages only the .ino source.
A selected directory stages C/C++, assembly, Arduino sources and headers,
with at most 512 entries and 8 MiB total. Symlinks within it are rejected.
Only a bounded, validated HEX file leaves the private compiler directory.

SIL report v2 names unsupported peripherals when firmware enables UART
(Serial), TWI (Wire) or SPI. An undriven input with a pull-up reads HIGH
inside firmware. An externally driven LOW overrides it. The simulated
manual GPIO link still requires an actively driven D7 for an acknowledgement.
Project input version 1 stays readable.

## Use your own sketch

`firmware.source` selects which source Arduino CLI compiles.

- `"project"` compiles the source in `project.scripts[projectPart]`. An optional `firmware.sketch` identifies a file-backed baseline for comparison.
- `"file"` compiles a workspace-relative `.ino` file or Arduino sketch directory listed under `backends.sil.inputs`. Fluxbench fingerprints the selected sources.

Select the host source with a workspace-relative path in `backends.sil.inputs`. Run projects whose code you trust. The CLI compiles or executes the selected local host source.

## Validated scope

The profile covers ATmega328P CPU instructions, Uno `PORTB`/`PORTC`/`PORTD` direction and digital levels, Timer0 for Arduino timing, and the manual `FP0` bank with masked direction, output and readback. The simulated host checks that it observes the acknowledgment before its deadline. Firmware using other peripherals needs additional validation.

Physical voltage integrity, propagation delay and execution on a radio require a bench test. The Python and C++ source trees also contain adapters for callers with an open UHD handle. The SIL commands use the simulated GPIO service.

## Timed analog input for custom local simulations

The local `UnoEmulator` accepts a third constructor argument
`{ readVoltage(pin, timeUs, cycles), onTrace(sample) }`. Use the compiled Uno
image, not the browser sketch preview. The callback supplies a finite voltage
for A0–A5 at the modeled ADC conversion start. AVR8js supplies the ADC reference,
quantization, and conversion completion; this is not a hardware aperture or
input-impedance model.

Each trace sample has `timeUs` (integer, rounded down), `cycles` (exact 16 MHz
clock cycles), `source`, `quantity`, `unit`, and `value`. Digital output traces
use `logic` / `1`. Conversion start produces `voltage` / `V` and completion
produces `adc` / `count`; the latter also reports `sampleTimeUs` and
`sampleCycles`. Within one emulation, callback order breaks ties; use cycles
to resolve events within a microsecond. A no-longer-driven pin does not
produce a logic level.

`examples/firmware/pwm-rc-adc` is a standard Arduino sketch using D5 Timer0
PWM and A0. The native firmware test compares returned ADC codes to the
voltage supplied at each sample and confirms a grounded A0 leaves the same
D5 PWM trace but produces zero ADC counts.
