import test from 'node:test';
import assert from 'node:assert/strict';
import { sweep, defaults } from '../../dist/studio/ofdm.mjs';
import { traces, asCsv } from '../../dist/studio/signal-plots.mjs';

test('sweep traces separate zero errors from positive estimates and show independently derived AWGN theory', () => {
  const data = { config: {...defaults, modulation:4, estimator:'coherent', channel:'awgn'}, path:{kind:'baseband'},
    sweep:[{snr:0,ber:.15,errors:150,bits:1000,evm:100,ser:.25}, {snr:10,ber:0,errors:0,bits:1000,evm:32,ser:0}] };
  const graph = traces('sweep',data,{berUnit:'ebn0'});
  assert.equal(graph.x,'Eb/N0 (dB)');
  assert.equal(graph.logY,true);
  assert.equal(graph.lines[0].points[1][1],null);
  const marker = graph.lines.find(line => line.markerOnly);
  assert.ok(marker && Math.abs(marker.points[0][1]-(1-Math.pow(.05,.001)))<1e-14);
  const theory = graph.lines.find(line => line.label === 'AWGN theory');
  assert.ok(Math.abs(theory.points[0][0]+10*Math.log10(2))<1e-12);
  assert.ok(Math.abs(theory.points[0][1]-.1586552539)<1e-7);
  assert.match(asCsv('sweep',data,{berUnit:'ebn0'}),/esN0Db,ebN0Db,observedBer/);
  assert.equal(traces('sweep',{...data,config:{...data.config,channel:'rayleigh'}},{}).lines.some(line=>line.label==='AWGN theory'),false);
});

test('coherent uncoded QPSK 0–10 dB Es/N0 follows independent AWGN reference', () => {
  const expected=[.1586552539,.104056012,.056495301,.023007138,.006004386,.000782701];
  const snrs=[0,2,4,6,8,10];
  const rows=sweep({modulation:4,symbols:700,channel:'awgn',estimator:'coherent',correctCfo:false},snrs);
  rows.forEach((row,i)=>{
    const p=expected[i], sigma=Math.sqrt(p*(1-p)/row.bits);
    assert.ok(Math.abs(row.ber-p)<=5*sigma,JSON.stringify({row,p,sigma}));
  });
  console.log(rows.map(r=>({snr:r.snr,ber:r.ber,bits:r.bits})));
});
