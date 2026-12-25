# From a wire to robot motion

- The [wired electronics bench](wired-workbench.md) derives nets from the Workbench project and probes actual DC terminal voltage and branch current.
- The [finite Uno runner](gpio-sil.md) models GPIO and selected AVR peripherals. On supported targets it records the ADC aperture and PWM edges on one clock.
- The [3D Robotics Studio](robotics-studio.md) models a tabletop differential-drive robot. The live browser uses a behavioral controller; the same world can replay a run produced with real compiled Uno firmware.

## Firmware and RC fixture

Install the [pinned Uno toolchain](gpio-sil.md) and run `npm ci --prefix native/sil`. Open `experiments/electronics-robotics/pwm-rc.fluxbench.json` in the Workbench to see the wiring. Use the local runner for compiled firmware on this circuit:

```sh
out=$(mktemp -d)
arduino-cli compile --fqbn arduino:avr:uno --output-dir "$out/rc" examples/firmware/pwm-rc-adc
node experiments/electronics-robotics/pwm-rc.mjs "$out/rc/pwm-rc-adc.ino.hex"
```

D5 drives a 1 kΩ resistor leading to A0; a 1 µF capacitor goes from A0 to ground. The runner compares the measured ADC counts with the voltage at each sampling time, not with the PWM average. In its control case D5 still toggles but the filter input moves to ground and A0 drops to zero. This uses a single ideal RC pole, not a general mixed-signal Workbench solver.

## Closed-loop tabletop replay

```sh
arduino-cli compile --fqbn arduino:avr:uno --output-dir "$out/robot" experiments/electronics-robotics/UnoLineFollower
node experiments/electronics-robotics/uno-robot.mjs "$out/robot/UnoLineFollower.ino.hex" --trace > nominal.json
node experiments/electronics-robotics/uno-robot.mjs "$out/robot/UnoLineFollower.ino.hex" --payload=heavy --surface=smooth --trace > heavy.json
node experiments/electronics-robotics/uno-robot.mjs "$out/robot/UnoLineFollower.ino.hex" --fault=weak-battery --trace > weak-battery.json
```

Open **Robotics** in the Workbench, then choose **Open compiled Uno replay**. The drive model takes the observed D5/D6 PWM average over each 10 ms world interval. ADC A0/A1 reads simulated reflectance from the previous world step. The battery, motor and surface are idealized; motor supply sag does not change Uno Vref or simulate a reset. No hardware calibration, switching spikes or 3D collisions are claimed.

Verify both compiled examples including fault behavior with `FLUXBENCH_RUN_SIL_INTEGRATION=1 node --test tests/sil/electronics-robotics.test.mjs`.
