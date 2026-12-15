import { sensorTypes } from './sensors.js';
import { componentLabel } from '../component-names.js';

function element(tag, text) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  return node;
}

// Keep the range and number controls mounted during ticks and drags.
export function mountSensorControls(host, onChange) {
  const controls = new Map();
  let indicators = [];
  function build(parts) {
    host.replaceChildren();
    controls.clear();
    indicators = [];
    for (const part of parts) {
      if (!Object.hasOwn(sensorTypes, part.type)) continue;
      const model = sensorTypes[part.type];
      const title = componentLabel(part, parts);
      const group = element('div');
      const heading = element('div');
      const output = element('output');
      heading.append(element('strong', title), output);
      group.append(heading);
      const fields = [];
      for (const {key, label, min, max, step, unit} of model.controls) {
        const row = element('label', label);
        const input = element('input');
        input.type = model.analog ? 'range' : 'checkbox';
        input.setAttribute('aria-label', title + ' ' + label);
        const value = part.props[key] ?? model.props[key];
        row.append(input);
        if (model.analog) {
          const number = element('input');
          Object.assign(input, {min, max, step, value});
          Object.assign(number, {type: 'number', min, max, step: 'any', value});
          number.setAttribute('aria-label', title + ' ' + label + ' value ' + unit);
          input.oninput = () => {
            number.value = input.value;
            onChange(part, key, input.valueAsNumber);
          };
          number.onchange = () => {
            if (!number.validity.valid || !Number.isFinite(number.valueAsNumber)) {
              number.value = part.props[key] ?? model.props[key];
              return;
            }
            input.value = number.value;
            onChange(part, key, number.valueAsNumber);
          };
          row.append(number, element('span', unit));
        } else {
          input.checked = !!value;
          input.onchange = () => onChange(part, key, Number(input.checked));
        }
        fields.push(input);
        group.append(row);
      }
      host.append(group);
      controls.set(part.id, {fields, output, model});
    }
    host.hidden = !controls.size;
    if (controls.size) {
      for (const part of parts.filter(p => p.type === 'buzzer' || p.type === 'led')) {
        const node = element('output');
        const name = componentLabel(part, parts);
        node.className = 'sensor-load';
        host.append(node);
        indicators.push({node, name, id: part.id});
      }
    }
  }
  function sample(result, running) {
    for (const [id, {output, model}] of controls) {
      const reading = result.sensors[id];
      if (!reading) continue;
      const text = reading.powered ? Object.entries(reading.outputs).map(([pin, sample]) =>
        pin + '  ' + (model.analog ? sample.voltage.toFixed(3) + ' V · ADC ' + sample.adc :
          sample.level ? 'HIGH' : 'LOW')).join(' / ') : 'Connect VCC and GND to the Uno';
      if (output.textContent !== text) output.textContent = text;
    }
    for (const {node, name, id} of indicators) {
      const active = running && result.active[id];
      const text = name + (running ? active ? ' on' : ' off' : ' idle');
      if (node.textContent !== text) {
        node.textContent = text;
        node.classList.toggle('active', !!active);
      }
    }
  }
  return {build, sample, focus(id) { controls.get(id)?.fields[0]?.focus(); }};
}
