import test from 'node:test';
import assert from 'node:assert/strict';
import {tracePin, tracePlot} from '../../dist/bench/uno-firmware.mjs';

test('a firmware wave is only available from a probed pin or wire attached to the captured Uno',()=>{
  const wire={kind:'wire',wire:{from:['led','A'],to:['uno','D13']},fraction:.2};
  assert.equal(tracePin(wire,'uno'),'D13');
  assert.equal(tracePin(wire,'other'),null);
  assert.equal(tracePin({kind:'pin',id:'uno',pin:'D12'},'uno'),'D12');
  assert.equal(tracePin({kind:'pin',id:'uno',pin:'D2'},'uno'),null);
});

test('the trace uses transition times, an undriven pin is not drawn low',()=>{
  const data={trace:{clockHz:16e6,cycles:16000,
    pinEvents:[{pin:'D13',mode:'Input',cycle:0},{pin:'D12',mode:'Low',cycle:1600}],
    outputs:[{pin:'D12',level:1,cycle:4800},{pin:'D12',level:0,cycle:6400}]}};
  assert.deepEqual(tracePlot(data,'D13'),{message:'Undriven · 0 transitions',path:'',duration:1});
  assert.deepEqual(tracePlot(data,'D12'),{message:'2 transitions',path:'M30.00 42 H90.00 V12 H120.00 V42 H300',duration:1});
});
