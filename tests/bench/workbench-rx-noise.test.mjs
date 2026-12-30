import test from 'node:test';
import assert from 'node:assert/strict';
import {solve} from '../../dist/data.js';
import {createWorkbenchIqSession} from '../../dist/bench/workbench-iq.mjs';
import {pairsToSc16} from '../../dist/rf-link/iq-source.mjs';
import {decodeOfdmPacket, encodeOfdmPacket} from '../../dist/rf-link/ofdm-packet.mjs';

const bytes = pairsToSc16(encodeOfdmPacket('ARM UP')).bytes;
function cable(lossDb) {
  const wire = {id:'cable', from:['tx','TX'], to:['rx','RX'], lengthM:lossDb, lossPerM:1};
  const state = {parts:[
    {id:'tx', type:'usrp', props:{txPower:0}},
    {id:'rx', type:'usrp', props:{noiseFigureDb:8}},
  ], wires:[wire]};
  const session = createWorkbenchIqSession(state, solve(state), {txId:'tx', bytes, sampleRate:1e6});
  session.start();
  session.advance(bytes.length/4);
  return {session, point:{kind:'wire', wire, fraction:1}};
}

test('ARM UP is not decoded at the virtual RX after 105 dB loss', () => {
  const {session, point} = cable(105);
  const received = session.read(point, session.snapshot().total);
  assert.equal(decodeOfdmPacket(received.samples), null);
});
