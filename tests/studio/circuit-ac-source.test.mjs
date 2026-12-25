import test from 'node:test';
import assert from 'node:assert/strict';
import { analyze, solve, parseDeck, deck, migrateCircuitSources, normalize } from '../../dist/studio/circuit-solver.mjs';

const close = (x,y,tol=1e-8)=>assert.ok(Math.abs(x-y)<tol, x+' != '+y);
const amp = [
  {id:'V1',a:'supply',b:'0',value:12,ac:0},
  {id:'V2',a:'input',b:'0',value:0,ac:1},
  {id:'E1',a:'out',b:'0',c:'input',d:'0',value:20},
  {id:'R1',a:'out',b:'supply',value:1000},
];
test('Independent excitation gives gain 20 at zero DC input, supply DC is not AC',()=>{
  close(solve(amp).voltages.out,0);
  close(solve(amp,{frequency:1000}).voltages.out,20);
  close(solve(amp,{frequency:1000}).voltages.supply,0);
  close(solve(parseDeck(deck(amp)),{frequency:1000}).voltages.out,20);
});
test('Unqualified SPICE DC source cannot silently become an AC source',()=>{
  const parts=parseDeck('V1 input 0 5\nR1 input 0 1k');
  assert.throws(()=>analyze({parts,mode:'ac',probe:'input'}), /AC.*source/i);
});
test('LC ringing must not be silently damped by a fixed coarse backward Euler grid',()=>{
  const parts=parseDeck('V1 in 0 5\nR1 in mid 1\nL1 mid out 1m\nC1 out 0 1u');
  assert.throws(()=>analyze({parts,mode:'step',probe:'out',duration:0.01}),/unsupported.*ngspice/i);
});

test('Signed excitation, default zero, migration and strict format',()=>{
  const manual = parseDeck('V1 input 0 DC 12 AC 2 180\nR1 input 0 1k');
  close(solve(manual,{frequency:1000}).voltages.input,-2);
  close(solve(manual).voltages.input,12);
  const current = parseDeck('I1 0 input DC 0 AC 1m\nR1 input 0 1k');
  close(solve(current,{frequency:1000}).voltages.input,1);
  assert.throws(()=>parseDeck('V1 in 0 DC 1 AC 1 90'),/Unsupported AC/);
  assert.throws(()=>normalize([{id:'R1',a:'in',b:'0',value:1,ac:1}]),/only supported/);
  const legacy=[{id:'V1',a:'in',b:'0',value:5}];
  assert.equal(normalize(legacy)[0].ac,0);
  assert.equal(migrateCircuitSources(legacy)[0].ac,5);
  assert.equal(migrateCircuitSources([...legacy,{id:'V2',a:'out',b:'0',value:3}])[0].ac,0);
  assert.equal(migrateCircuitSources([{...legacy[0],ac:0}])[0].ac,0);
});

test('Native path rejects omitted AC before invoking an external solver', async()=>{
  const { ngspice } = await import('../../scripts/circuit-ngspice.mjs');
  const result = await ngspice({parts:parseDeck('V1 input 0 5\nR1 input 0 1k'),mode:'ac',probe:'input'});
  assert.equal(result.ok,false);
  assert.match(result.error,/AC.*source/i);
});
test('Independent ngspice gain is 20, not the browser result reused', {skip:!process.env.FLUXBENCH_NGSPICE}, async()=>{
  const { ngspice } = await import('../../scripts/circuit-ngspice.mjs');
  const result = await ngspice({parts:amp,mode:'ac',probe:'out',start:100,stop:1000});
  assert.equal(result.ok,true,result.error);
  for(const [,v] of result.points) close(v,20);
});
