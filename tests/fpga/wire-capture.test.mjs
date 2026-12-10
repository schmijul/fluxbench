import test from 'node:test';
import assert from 'node:assert/strict';
import { captureFpgaWires } from '../../dist/fpga/wire-capture.js';
import { DEFAULT_HDL, createFirExample } from '../../dist/fpga/example.js';
import { fpgaWiring } from '../../dist/fpga/wiring.js';

test('a completed native capture belongs to the validated input and monitor wires only', () => {
  const state = createFirExample(DEFAULT_HDL);
  const boardId = state.parts.find(part => part.type === 'fpga').id;
  const wiring = fpgaWiring(state, boardId);
  const input = state.wires.find(wire => wire.to[0] === boardId && wire.to[1] === 'IQ_IN');
  const output = state.wires.find(wire => wire.from[0] === boardId && wire.from[1] === 'IQ_OUT');
  const irrelevant = state.wires.find(wire => wire.from[1] === 'GPIO_OUT0');
  const result = {
    status: 'ok', clockHz: 1_000_000,
    cycles: [
      { cycle: 0, input: null, output: null },
      { cycle: 1, input: [1000,-500], output: null },
      { cycle: 2, input: null, output: [500,-250] },
    ],
  };
  const capture = captureFpgaWires(state, boardId, wiring, result);
  const measure = wire => capture.measure({kind:'wire',wire});
  assert.equal(capture.outputWire, output);
  assert.deepEqual(measure(input).first, {cycle:1,i:1000,q:-500});
  assert.deepEqual(measure(output).first, {cycle:2,i:500,q:-250});
  assert.deepEqual(measure(output).points[1], {cycle:1,i:null,q:null});
  assert.equal(measure(irrelevant), null);
  assert.equal(measure({...output}), null);
  assert.equal(captureFpgaWires(state, boardId, wiring, {...result, status:'error'}), null);
  const late = captureFpgaWires(state, boardId, wiring, {
    ...result,
    cycles: Array.from({length:400}, (_,cycle) => ({cycle,output: cycle === 300 ? [20,10] : null})),
  }).measure({kind:'wire',wire:output});
  assert.equal(late.first.cycle,300);
  assert.equal(late.points[0].cycle,284);
  assert.deepEqual(late.points[16],{cycle:300,i:20,q:10});
});
