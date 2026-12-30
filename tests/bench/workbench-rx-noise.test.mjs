import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {solve} from '../../dist/data.js';
import {createWorkbenchIqSession, encodeWorkbenchProbeSc16} from '../../dist/bench/workbench-iq.mjs';
import {pairsToSc16} from '../../dist/rf-link/iq-source.mjs';
import {encodeOfdmPacket} from '../../dist/rf-link/ofdm-packet.mjs';

const bytes = pairsToSc16(encodeOfdmPacket('ARM UP')).bytes;
function cable(lossDb, pause = false) {
  const wire = {id:'cable', from:['tx','TX'], to:['rx','RX'], lengthM:lossDb, lossPerM:1};
  const state = {parts:[
    {id:'tx', type:'usrp', props:{txPower:0}},
    {id:'rx', type:'usrp', props:{noiseFigureDb:8}},
  ], wires:[wire]};
  const session = createWorkbenchIqSession(state, solve(state), {txId:'tx', bytes, sampleRate:1e6});
  session.start();
  if (pause) {
    session.advance(37);
    session.pause();
    session.start();
  }
  session.advance(bytes.length/4);
  return {session, point:{kind:'wire', wire, fraction:1}};
}

test('ARM UP is not decoded at the virtual RX after 105 dB loss', () => {
  const {session, point} = cable(105);
  assert.equal(session.receivePacket(point).text, null);
});

test('virtual RX matches the ARM UP seed sweep and the 290 K noise floor', () => {
  for (const [loss, min, max] of [[60,200,200],[90,200,200],[95,198,198],[100,30,80],[105,0,0]]) {
    const {session, point} = cable(loss);
    let decoded = 0;
    for (let seed=1; seed<=200; seed++) {
      const rx = session.receivePacket(point, seed);
      assert.ok(Math.abs(rx.rxPowerDbm + loss) < 1e-10);
      assert.ok(Math.abs(rx.noisePowerDbm + 106) < .05);
      assert.ok(Math.abs(rx.snrDb - (106-loss)) < .05);
      if (rx.text !== null) {
        assert.equal(rx.text, 'ARM UP');
        decoded++;
      }
    }
    console.log(loss, 'dB loss:', decoded, 'of 200 decoded');
    assert.ok(decoded >= min && decoded <= max);
  }
});

test('pause and probe movement preserve the RX result and noiseless SC16 cable samples', () => {
  const {session, point} = cable(100, true);
  const continuous = cable(100);
  const expected = continuous.session.receivePacket(continuous.point, 1);
  const moved = {...point, fraction:.2};
  const pairs = encodeOfdmPacket('ARM UP');
  const read = () => session.read(moved, pairs.length).samples;
  const before = read();
  assert.deepEqual(before, pairs.map(pair => pair.map(x => x * .1)));
  const exported = encodeWorkbenchProbeSc16(before);
  assert.deepEqual(session.receivePacket(moved), expected);
  session.receivePacket(point, 77);
  assert.deepEqual(session.receivePacket(point), expected);
  assert.deepEqual(read(), before);
  assert.deepEqual(encodeWorkbenchProbeSc16(read()), exported);
});

test('RX includes filter insertion loss, amplifier gain, TX power and receiver noise figure', () => {
  const state = JSON.parse(readFileSync(new URL('../../dist/examples/rf-probe.fluxbench.json', import.meta.url)));
  state.parts.find(p => p.id === 'rx').props.noiseFigureDb = 5;
  const session = createWorkbenchIqSession(state, solve(state), {txId:'tx', bytes, sampleRate:1e6});
  session.start();
  session.advance(bytes.length/4);
  const rx = session.receivePacket({kind:'wire', wire:state.wires.at(-1), fraction:0});
  assert.equal(rx.text, 'ARM UP');
  assert.ok(Math.abs(rx.rxPowerDbm - (-15 - 7 - 1 - 3 + 12 - 4)) < 1e-10);
  assert.ok(Math.abs(rx.noisePowerDbm + 109) < .05);
});
