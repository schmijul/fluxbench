const analogPins = ['VCC', 'OUT', 'GND'];

function control(key, label, min, max, step, unit = '') {
  return { key, label, min, max, step, unit };
}

function sensor(name, description, props, controls, analog = true, pins = analogPins) {
  return { name, category: 'Sensors', pins, description, props, controls, analog };
}

export const sensorTypes = {
  tmp36: sensor('TMP36', 'Analog temperature sensor', { temperatureC: 22 }, [
    control('temperatureC', 'Temperature', -40, 125, 1, '°C'),
  ]),
  ldr: sensor('LDR', 'Light-dependent resistor with a 10 kΩ divider', { lightLux: 100 }, [
    control('lightLux', 'Illuminance', 0, 10000, 1, 'lx'),
  ]),
  potentiometer: sensor('Potentiometer', 'Adjustable voltage divider', { position: 50 }, [
    control('position', 'Position', 0, 100, 1, '%'),
  ]),
  ntc: sensor('NTC thermistor', '10 kΩ thermistor with a 10 kΩ divider', { temperatureC: 22 }, [
    control('temperatureC', 'Temperature', -40, 125, 1, '°C'),
  ]),
  soilMoisture: sensor('Soil moisture', 'Analog soil moisture module', { moisture: 50 }, [
    control('moisture', 'Moisture', 0, 100, 1, '%'),
  ]),
  pir: sensor('PIR motion', 'Digital motion detector', { motion: 0 }, [
    control('motion', 'Motion', 0, 1, 1),
  ], false),
  tilt: sensor('Tilt switch', 'Digital tilt switch module', { tilted: 0 }, [
    control('tilted', 'Tilted', 0, 1, 1),
  ], false),
  hall: sensor('Hall switch', 'Digital magnetic field switch module', { magneticField: 0 }, [
    control('magneticField', 'Magnetic field', 0, 1, 1),
  ], false),
  joystick: sensor('Joystick', 'Two-axis analog joystick', { x: 0, y: 0 }, [
    control('x', 'X position', -100, 100, 1, '%'),
    control('y', 'Y position', -100, 100, 1, '%'),
  ], true, ['VCC', 'X', 'Y', 'GND']),
};

export function validateSensorProps(type, props = {}) {
  if (!Object.hasOwn(sensorTypes, type)) throw new TypeError(`Unknown sensor type: ${type}`);
  if (props === null || typeof props !== 'object' || Array.isArray(props)) {
    throw new TypeError('Sensor properties must be an object');
  }

  const { controls, analog } = sensorTypes[type];
  for (const [key, value] of Object.entries(props)) {
    const field = controls.find((candidate) => candidate.key === key);
    if (!field) throw new TypeError(`Unknown property for ${type}: ${key}`);
    if (!Number.isFinite(value) || value < field.min || value > field.max ||
        (!analog && !Number.isInteger(value))) {
      throw new RangeError(`Invalid ${type} property ${key}: expected a number from ${field.min} to ${field.max}`);
    }
  }
}

function sensorVoltages(type, props, supplyV) {
  switch (type) {
    case 'tmp36':
      return { OUT: 0.5 + props.temperatureC * 0.01 };
    case 'ldr': {
      // Model a photoresistor of 10 kΩ at 100 lx with a 0.7 exponent.
      const conductanceRatio = (props.lightLux / 100) ** 0.7;
      return { OUT: supplyV * conductanceRatio / (1 + conductanceRatio) };
    }
    case 'potentiometer':
      return { OUT: supplyV * props.position / 100 };
    case 'ntc': {
      const kelvin = props.temperatureC + 273.15;
      const resistanceRatio = Math.exp(3950 * (1 / kelvin - 1 / 298.15));
      return { OUT: supplyV / (1 + resistanceRatio) };
    }
    case 'soilMoisture':
      return { OUT: supplyV * props.moisture / 100 };
    case 'pir':
      return { OUT: supplyV * props.motion };
    case 'tilt':
      return { OUT: supplyV * props.tilted };
    case 'hall':
      return { OUT: supplyV * props.magneticField };
    case 'joystick':
      return { X: supplyV * (props.x + 100) / 200, Y: supplyV * (props.y + 100) / 200 };
  }
}

export function sensorReading(type, props = {}, supplyV = 0) {
  validateSensorProps(type, props);
  if (!Number.isFinite(supplyV) || supplyV < 0) {
    throw new RangeError('Sensor supply must be a nonnegative finite voltage');
  }

  const powered = supplyV > 0;
  const { props: defaults, analog } = sensorTypes[type];
  const voltages = sensorVoltages(type, { ...defaults, ...props }, supplyV);
  const outputs = {};
  for (const [pin, rawVoltage] of Object.entries(voltages)) {
    const voltage = powered ? Math.max(0, Math.min(supplyV, rawVoltage)) : 0;
    outputs[pin] = {
      voltage,
      adc: analog ? Math.min(1023, Math.floor(voltage / 5 * 1024)) : Number(voltage > 0),
      level: analog ? Number(voltage >= 3) : Number(voltage > 0),
    };
  }
  return { powered, supplyV, outputs };
}
