import { readInput, solve } from '../data.js';
import { compileSketch } from '../runtime.js';
import { createButtonLedExample } from '../examples/button-led.js';
import { netKey, resolveBoard } from './topology.mjs';

const uno = 'button-led-uno', button = 'button-led-button', led = 'button-led-led';
const end = (id, pin) => [id, pin];
const hole = pin => end('breadboard', pin);
const cable = (from, to) => ({from, to});

export function createBreadboardSession() {
  let pressed = false, groundHole = 'GND5';
  function read() {
    const state = createButtonLedExample();
    state.inputs = { [button]: pressed ? 1 : 0 };
    state.wires = [
      cable(end(button, 'OUT'), hole('A3')), cable(hole('E3'), end(uno, 'D2')),
      cable(end(uno, 'D13'), hole('A8')), cable(hole('D8'), end(led, 'A')),
      cable(end(uno, 'GND'), hole('GND2')), cable(hole(groundHole), end(led, 'K')),
    ];
    const compact = resolveBoard(state);
    const machine = compileSketch(compact.scripts[uno]);
    const gpio = machine.advance(40, pin => readInput(compact, uno, pin));
    return {pressed, d13: gpio[13] ?? gpio.D13 ? 'HIGH' : 'LOW',
      led: Boolean(solve(compact, { [uno]: gpio }).active[led]),
      groundConnected: netKey('GND2') === netKey(groundHole),
      groundHole, warnings: [...(compact.boardWarnings ?? [])]};
  }
  return {
    read,
    press(value) { if (typeof value !== 'boolean') throw new TypeError('pressed must be boolean'); pressed=value; return read(); },
    moveGround(value) { if (!/^GND(?:[1-9]|1[0-4])$/.test(value) || value === 'GND2') throw new RangeError('Choose an unoccupied GND1–GND14 hole'); groundHole=value; return read(); }
  };
}
