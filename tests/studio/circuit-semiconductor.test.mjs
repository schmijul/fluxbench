import test from 'node:test';
import assert from 'node:assert/strict';
import { solve, normalize, deck, parseDeck, analyze } from '../../dist/studio/circuit-solver.mjs';
import { connections, exportXML } from '../../dist/studio/circuit-kicad.mjs';
import { ngspice } from '../../scripts/circuit-ngspice.mjs';
import { spawnSync } from 'node:child_process';
const close = (a,b,tol=1e-7) => assert.ok(Math.abs(a-b)<tol, `${a} vs ${b}`);
const fixture = (type, sign=1, drive=type==='Q'?.65:1.5) => normalize([
  { id:'V1', a:'in', b:'0', value:5*sign },
  { id:'R1', a:'in', b:'out', value:1000 },
  { id:'V2', a:'gate', b:'0', value:drive*sign },
  { id:type+'1', a:'out', b:'0', c:'gate', value:type==='Q'?100:1,
    model:sign===1?`fb-${type.toLowerCase()}-1`:type==='Q'?'fb-q-pnp-1':'fb-m-pmos-1', ...(type==='M'?{kp:.02}:{}) }
]);
test('PNP and PMOS preserve signed mirrored loads and current KCL across a drive sweep', () => {
  for (const [type,drives] of [['Q',[.45,.55,.65,.7]],['M',[.8,1,1.2,1.5,2]]]) for (const drive of drives) {
    const pos=fixture(type,1,drive), neg=fixture(type,-1,drive);
    const a=solve(pos), b=solve(neg), id=type+'1';
    close(a.voltages.out,-b.voltages.out);
    close(a.currents[id],-b.currents[id]);
    close(a.currents.R1,a.currents[id]);
    close(b.currents.R1,b.currents[id]);
    if(type==='Q') close(a.baseCurrents[id],-b.baseCurrents[id]);
    assert.deepEqual(parseDeck(deck(neg)),neg);
  }
});
test('High-side PMOS and PNP with positive supply preserve source/emitter roles', () => {
  for(const type of ['M','Q']) {
    const drive=type==='M'?3.5:4.35;
    const parts=normalize([{id:'V1',a:'supply',b:'0',value:5},{id:'R1',a:'out',b:'0',value:1e3},{id:'V2',a:'gate',b:'0',value:drive},{id:type+'1',a:'out',b:'supply',c:'gate',value:type==='M'?1:100,model:type==='M'?'fb-m-pmos-1':'fb-q-pnp-1',...(type==='M'?{kp:.02}:{})}]);
    const r=solve(parts); assert.ok(r.voltages.out>0 && r.voltages.out<5);
    close(r.currents.R1,-r.currents[type+'1']);
  }
});
test('DC sweep analysis of PMOS preserves turnoff and on-state', () => {
  const {points}=analyze({ mode:'dc', source:'V2', low:-2, high:0, parts:fixture('M',-1), probe:'out' });
  assert.equal(points.length,101);
  close(points[0][1],solve(fixture('M',-1,2)).voltages.out);
  close(points.at(-1)[1],-5);
});
test('Numerical Shockley diodes and high Vf legacy LED roundtrip', () => {
  for (const n of [1,2]) {
    const src=`V1 in 0 1\nR1 in out 1k\nD1 out 0 sample\n.model sample D(N=${n} IS=1e-14)`;
    const parts=parseDeck(src), result=solve(parts), v=result.voltages.out;
    close(result.currents.D1, 1e-14*Math.expm1(v/(n*8.617333262e-5*300.15)));
    assert.deepEqual(parseDeck(deck(parts)),parts);
  }
  const old=normalize([{id:'D1',a:'out',b:'0',value:4}]);
  close(parseDeck(deck(old))[0].value,4);
});
test('Level-1 numeric import rejects unknown parameters, directives, invalid types and oversized input', () => {
  const line='M1 out gate 0 0 sample W=1u L=1u\n';
  const parsed=parseDeck(line+'.model sample NMOS(VTO=1 LEVEL=1 KP=20m)');
  assert.equal(parsed[0].kp,.02);
  for (const model of [
    '.model sample NMOS(LEVEL=2 KP=.02 VTO=1)', '.model sample NMOS(LEVEL=1 KP=.02 VTO=1 LAMBDA=0)',
    '.model sample NMOS(LEVEL=1 KP=NaN VTO=1)', '.model sample NMOS(LEVEL=1 KP=1e999 VTO=1)',
    '.model sample NMOS(LEVEL=1 KP=.02 VTO=1 VTO=2)', '.model sample NMOS(LEVEL=1 KP=.02 VTO=-1)',
    '.model sample D(IS=1e-14 N=1)', '.model sample NMOS(LEVEL=1 KP=.02 VTO=1)\n.include private',
    '.model sample NMOS(LEVEL=1 KP=.02 VTO=1)\n.control\n.endc',
    '.model sample NMOS(LEVEL=1 KP=.02 VTO=1)\n.model SAMPLE NMOS(LEVEL=1 KP=.02 VTO=1)',
    '.model sample NMOS(LEVEL=1 KP=.02 VTO=1)\n'+' '.repeat(2*1024*1024)
  ]) assert.throws(()=>parseDeck(line+model));
});
test('KiCad preserves PMOS pin roles, threshold magnitude and KP', () => {
  const components=[{ref:'M1',value:'1',model:'fb-m-pmos-1',kp:'20m',order:'cab'}];
  const parts=connections(components,[{name:'gate',pins:[{ref:'M1',pin:'1'}]},{name:'0',pins:[{ref:'M1',pin:'2'}]},{name:'supply',pins:[{ref:'M1',pin:'3'}]}]);
  assert.deepEqual([parts[0].a,parts[0].b,parts[0].c,parts[0].kp],['0','supply','gate',.02]);
  assert.match(exportXML(parts),/Fluxbench.KP">0.02/);
});
const native=spawnSync(process.env.FLUXBENCH_NGSPICE || 'ngspice',['--version']).status===0;
test('Independent ngspice agrees at each PNP, PMOS and diode operating point', {skip:!native}, async()=>{
  for(const [type,drives] of [['Q',[.45,.55,.65,.7]],['M',[.8,1,1.2,1.5,2]]]) for(const drive of drives){
    const parts=fixture(type,-1,drive), expected=solve(parts).voltages.out;
    const result=await ngspice({parts});
    assert.equal(result.ok,true,JSON.stringify(result));
    close(result.voltages.out,expected,.025);
  }
  for(const n of [1,2]) {
    const parts=parseDeck(`V1 in 0 1\nR1 in out 1k\nD1 out 0 sample\n.model sample D(N=${n} IS=1e-14)`);
    const result=await ngspice({parts}); assert.equal(result.ok,true);
    close(result.voltages.out,solve(parts).voltages.out,.025);
  }
});

test('1N4148 numeric DC model retains fractional emission and series resistance', () => {
  const src = 'V1 in 0 5\nR1 in out 100\nD1 out 0 1N4148\n.model 1N4148 D(IS=2.52n N=1.752 RS=0.568)';
  const parts = parseDeck(src);
  assert.deepEqual(parseDeck(deck(parts)), parts);
  const {currents, voltages} = solve(parts);
  const i = currents.R1;
  close(voltages.out, 1.752 * 8.617333262e-5 * 300.15 * Math.log1p(i / 2.52e-9) + .568*i);
  for (const invalid of ['RS=-1', 'RS=0.5 CJO=2p', 'RS=1 N=2'])
    assert.throws(() => parseDeck(src.replace('RS=0.568', invalid)));
});
