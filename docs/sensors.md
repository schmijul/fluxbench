# Sensors on the Uno bench

Choose **Project → Load temperature alarm → Start simulation** to try a wired example. Move the temperature slider through 30 °C and probe the wire into A0 to see voltage and ADC counts. The active buzzer has a visual on/off indicator. The example runs silently.

## Build a sensor circuit

Add a sensor from **Sensors**. Connect Uno **5V** or **3V3** to the sensor’s **VCC**, and wire its **GND** directly to **GND** on the same Uno. Wire the analog sensor's **OUT** to **A0–A5**. For a joystick, wire **X** and **Y** to separate analog inputs. Wire a digital sensor's **OUT** to **D2–D13** and configure that pin as an input.

Use the sensor controls to change the simulated environment or position while the sketch is running. An unpowered sensor produces zero on all outputs.

| Sensor | Control | Output |
| --- | --- | --- |
| TMP36 | Temperature, −40 to 125 °C | 0.50 V at 0 °C, increasing by 10 mV per °C |
| LDR | Illuminance, 0 to 10,000 lx | Voltage rises with light in a modeled 10 kΩ divider |
| Potentiometer | Position, 0 to 100% | Proportional to position and supply voltage |
| NTC thermistor | Temperature, −40 to 125 °C | Voltage rises with temperature in a modeled 10 kΩ divider |
| Soil moisture | Moisture, 0 to 100% | Proportional to moisture and supply voltage |
| PIR motion | Motion, 0 or 1 | HIGH when motion is active |
| Tilt switch | Tilted, 0 or 1 | HIGH when tilted |
| Hall switch | Magnetic field, 0 or 1 | HIGH when the field is active |
| Joystick | X and Y, −100 to 100% independently | Each axis is at half the supply at center |

Analog readings use the Uno's 5 V ADC reference. For example, a potentiometer turned all the way up reads 1023 with a 5 V supply and 675 with a 3.3 V supply. Output voltage is limited to the sensor supply.

## Temperature alarm example

Open [sensor-lab.fluxbench.json](../dist/examples/sensor-lab.fluxbench.json). The TMP36 named `temp` feeds **A0**. The buzzer named `alarm` has **IN** connected to **D8** and **GND** connected to Uno ground. The LED is on **D13**. Increase the temperature from 22 °C to 30 °C and watch the buzzer and LED turn on when the ADC reading reaches 163. Lower the temperature to turn them off.

The sketch interpreter accepts `analogRead(A0)` through `analogRead(A5)` and the numeric channels 0 through 5. It supports initialized local `int` and `float` variables. Analog counts use `min(1023, floor(volts / 5 × 1024))`, so the 163-count threshold is approximate. Use `digitalRead` for the switch modules. Project saves include the input values.

[Drive the same example from Python](python-api.md) with `run_digital_project`. For example, a step of `{"advanceMs": 50, "sensors": {"temp": {"temperatureC": 40}}}` sets the input before advancing the sketch. The returned state includes the sensor output, serial samples and actuator states.

| Project type | Numeric property |
| --- | --- |
| `tmp36`, `ntc` | `temperatureC` |
| `ldr` | `lightLux` |
| `potentiometer`, `soilMoisture` | `position`, `moisture` respectively |
| `pir`, `tilt`, `hall` | `motion`, `tilted`, `magneticField` respectively |
| `joystick` | `x` and `y` |

The LDR model assumes 10 kΩ at 100 lx with a 0.7 exponent. The NTC assumes 10 kΩ at 25 °C and a 3950 K beta coefficient. The inputs are instantaneous. Response time, hysteresis, sensor noise, supply loading and individual calibration are outside these models.
