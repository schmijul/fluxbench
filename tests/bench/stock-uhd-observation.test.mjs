import test from 'node:test';
import assert from 'node:assert/strict';
import {makeStockUhdObservation,readStockUhdFrames} from '../../dist/bench/stock-uhd-observation.mjs';

function frame(first, end, rows) {
  return {kind:'frame',first,end,sampleRate:1000000,carrierHz:915000000,wires:rows};
}
function wire(samples) {
  const b=Buffer.alloc(16*samples.length);
  samples.forEach(([i,q],index)=>{b.writeDoubleLE(i,index*16);b.writeDoubleLE(q,index*16+8);});
  return {id:'same-wire',lengthM:4,lossDb:8,iq:b.toString('base64')};
}

test('host samples retain logical clock and project onto the selected cable position',()=>{
  const obs=makeStockUhdObservation();
  const point={kind:'wire',wire:{id:'same-wire'},fraction:.5};
  assert.equal(obs.read(point),null);
  obs.accept(frame(0,2,[wire([[.5,-.5],[.25,0]])]));
  obs.accept(frame(2,3,[wire([[.125,0]])]));
  const measured=obs.read(point,2);
  assert.equal(measured.firstSample,1);
  assert.equal(measured.endExclusive,3);
  assert.equal(measured.distanceM,2);
  assert.equal(measured.lossDb,4);
  assert.equal(measured.samples[0][0],.25*10**(-4/20));
  assert.equal(obs.read({...point,wire:{id:'not-connected'}}),null);
});

test('rejects gaps, mislabeled packets and abbreviated completion instead of fabricating data',()=>{
  const obs=makeStockUhdObservation();
  assert.throws(()=>obs.accept(frame(1,2,[])),/Invalid/);
  assert.throws(()=>obs.accept({kind:'done',txPairs:2048,rxPairs:0,rxSha256:'0'.repeat(64)}),/Invalid/);
  assert.throws(()=>obs.accept(frame(0,2,[wire([[.25,0]])])),/Invalid/);
  obs.accept(frame(0,2,[]));
  assert.equal(obs.read({kind:'wire',wire:{id:'not-connected'}}),null);
});

test('frames are consumed before EOF and malformed response cannot count as complete',async()=>{
  let feed;
  const source=new ReadableStream({start(controller){feed=controller;}});
  const response=new Response(source,{headers:{'content-type':'application/x-ndjson'}});
  const enc=new TextEncoder(), events=[];
  let observed;
  const first=new Promise(resolve=>{observed=resolve;});
  const finished=readStockUhdFrames(response,value=>{events.push(value);observed();});
  feed.enqueue(enc.encode('{"kind":"frame"}\n{"kind":'));
  await first;
  assert.deepEqual(events,[{kind:'frame'}]);
  feed.close();
  await assert.rejects(finished,/Incomplete/);
});
