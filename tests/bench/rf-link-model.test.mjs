import test from 'node:test';
import assert from 'node:assert/strict';
import {runRfLink, RF_LINK_DEFAULTS, RF_LINK_PRESETS} from '../../dist/rf-link/model.mjs';

const stage = (r,id) => r.forward.stages.find(s=>s.id===id).powerDbm;

test('nominal packet decodes, then an independently decoded matching ACK returns',()=>{
  const r=runRfLink({payload:'Grüße 📡'});
  assert.equal(r.schemaVersion,1);
  assert.equal(r.forward.decoded,true);
  assert.equal(r.forward.payload,'Grüße 📡');
  assert.equal(r.reverse.decoded,true);
  assert.match(r.reverse.payload,/^ACK:[0-9a-f]{4}$/);
  assert.equal(r.ackReceived,true);
  assert.deepEqual(r.forward.stages.map(x=>x.id),['tx','filter','amp','channel','rx']);
  assert.ok(r.forward.stages.every(x=>Number.isFinite(x.powerDbm)));
});

test('weak signal, carrier offset and independent reverse loss have distinct observed conditions',()=>{
  const good=runRfLink(RF_LINK_PRESETS.nominal), weak=runRfLink(RF_LINK_PRESETS.weakSignal),
    cfo=runRfLink(RF_LINK_PRESETS.frequencyOffset), lost=runRfLink(RF_LINK_PRESETS.lostAck);
  assert.equal(good.ackReceived,true);
  assert.equal(weak.forward.decoded,false); assert.equal(weak.reverse,null); assert.ok(weak.forward.snrDb<0);
  assert.equal(cfo.forward.decoded,false); assert.equal(cfo.reverse,null); assert.ok(cfo.forward.snrDb>30);
  assert.equal(lost.forward.decoded,true); assert.equal(lost.reverse.decoded,false); assert.equal(lost.ackReceived,false);
  assert.ok(lost.reverse.snrDb<0); assert.ok(['invalid_header','crc_mismatch'].includes(lost.reverse.reason));
});

test('gain and filter have actual measured effects and energy is not invented',()=>{
  const low=runRfLink({ampGainDb:5}), high=runRfLink({ampGainDb:15});
  assert.ok(Math.abs((stage(high,'amp')-stage(low,'amp'))-10)<0.02);
  assert.ok(Math.abs((stage(high,'channel')-stage(low,'channel'))-10)<0.02);
  const narrow=runRfLink({filterCutoffHz:3000}), wide=runRfLink({filterCutoffHz:35000});
  assert.ok(stage(narrow,'filter') < stage(wide,'filter')-0.5);
  assert.ok(Math.abs((stage(high,'amp')-stage(high,'channel'))-RF_LINK_DEFAULTS.attenuationDb)<0.02);
});

test('seeded waveform/noise and decoded outputs reproduce bit for bit',()=>{
  const options={seed:31,attenuationDb:75,payload:'different'};
  assert.deepEqual(runRfLink(options),runRfLink(options));
  assert.notDeepEqual(runRfLink(options),runRfLink({...options,seed:32}));
});

test('a packet with a valid header but corrupted data is rejected by CRC',()=>{
  const r=runRfLink({attenuationDb:82,seed:7});
  assert.equal(r.forward.reason,'crc_mismatch');
  assert.equal(r.forward.payload,null);
  assert.equal(r.forward.decoded,false);
  assert.equal(r.reverse,null);
  assert.equal(r.ackReceived,false);
});

test('validates keys, numeric ranges and UTF-8 byte length',()=>{
  assert.throws(()=>runRfLink({unk:1}),/Unknown option/);
  assert.throws(()=>runRfLink({txDbm:'0'}),/txDbm/);
  assert.throws(()=>runRfLink({seed:0}),/seed/);
  assert.throws(()=>runRfLink({seed:1.5}),/seed/);
  assert.throws(()=>runRfLink({frequencyOffsetHz:NaN}),/frequencyOffsetHz/);
  assert.throws(()=>runRfLink({returnAttenuationDb:-1}),/returnAttenuationDb/);
  assert.throws(()=>runRfLink({payload:'📡'.repeat(17)}),/64 bytes/);
  assert.equal(runRfLink({payload:''}).forward.payload,'');
});
