import { test } from 'node:test';
import assert from 'node:assert/strict';
import { netKey, resolveBoard } from './topology.mjs';
import {createButtonLedExample} from '../examples/button-led.js';
import {readInput, solve} from '../data.js';
import {compileSketch} from '../runtime.js';

const wire=(from,to)=>({from,to});
const h=x=>['breadboard',x];
function boardFixture() {
 const p=createButtonLedExample(); p.parts.push({id:'breadboard',type:'breadboard'});
 p.wires=[
  wire(['button-led-button','OUT'],h('A1')),wire(h('E1'),['button-led-uno','D2']),
  wire(['button-led-uno','D13'],h('F3')),wire(h('J3'),['button-led-led','A']),
  wire(['button-led-uno','GND'],h('GND1')),wire(h('GND7'),['button-led-led','K'])
 ];
 return p;
}
test('terminal groups, trench and split rail match stated topology',()=>{
 assert.equal(netKey('A1'),netKey('E1')); assert.equal(netKey('F1'),netKey('J1'));
 assert.notEqual(netKey('E1'),netKey('F1')); assert.notEqual(netKey('A1'),netKey('A2'));
 assert.equal(netKey('GND1'),netKey('GND7'));assert.notEqual(netKey('GND7'),netKey('GND8'));
 for (const hole of ['A0','A15','K1','GND0','GND15','',null]) assert.equal(netKey(hole),null);
});
test('existing sketch and real solver work through breadboard; gap and split disconnect',()=>{
 const state=boardFixture(), resolved=resolveBoard(state);
 assert.deepEqual(resolved.boardWarnings,[]);
 assert.equal(readInput({...resolved,inputs:{'button-led-button':1}},'button-led-uno','D2'),1);
 assert.equal(readInput({...resolved,inputs:{'button-led-button':0}},'button-led-uno','D2'),0);
 const sketch=compileSketch(state.scripts['button-led-uno']);
 const high=sketch.advance(100, n=>readInput({...resolved,inputs:{'button-led-button':1}},'button-led-uno',n));
 assert.equal(solve(resolved,{'button-led-uno':high}).active['button-led-led'],true);
 const low=sketch.advance(100, n=>readInput({...resolved,inputs:{'button-led-button':0}},'button-led-uno',n));
 assert.equal(solve(resolved,{'button-led-uno':low}).active['button-led-led'],false);
 state.wires[1]=wire(h('F1'),['button-led-uno','D2']);
 assert.equal(readInput({...resolveBoard(state),inputs:{'button-led-button':1}},'button-led-uno','D2'),0);
 state.wires[5]=wire(h('GND8'),['button-led-led','K']);
 assert.equal(solve(resolveBoard(state),{'button-led-uno':{13:1}}).active['button-led-led'],false);
 state.wires.push(wire(h('GND7'),h('GND8')));
 assert.equal(solve(resolveBoard(state),{'button-led-uno':{13:1}}).active['button-led-led'],true);
});
test('contention, invalid holes and unsupported roles warn and never infer misleading connections',()=>{
 const s=boardFixture();
 s.wires.push(wire(['button-led-uno','D13'],h('B1')),wire(h('Q1'),['button-led-led','A']));
 let result=resolveBoard(s);
 assert.ok(result.boardWarnings.some(w=>w.includes('multiple sources')));
 assert.ok(result.boardWarnings.some(w=>w.includes('Invalid breadboard')));
 assert.equal(readInput({...result,inputs:{'button-led-button':1}},'button-led-uno','D2'),0);
 const t=boardFixture();t.wires.push(wire(['button-led-uno','D3'],h('C1')));
 result=resolveBoard(t);
 assert.ok(result.boardWarnings.some(w=>w.includes('unsupported endpoint')));
 assert.equal(readInput({...result,inputs:{'button-led-button':1}},'button-led-uno','D2'),0);
});
