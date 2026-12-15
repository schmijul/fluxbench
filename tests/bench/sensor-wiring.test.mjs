import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {migrateProject, parseProject, serializeProject} from '../../dist/project/codec.js';
import {connectionError, readInput, solve} from '../../dist/data.js';
import {readMeasurement} from '../../dist/bench/measurement.js';

const alarm = () => parseProject(readFileSync(new URL('../../dist/examples/sensor-lab.fluxbench.json',import.meta.url), 'utf8'));

test('a live probe follows the TMP36 from output through cable to the Uno ADC', () => {
  const state = parseProject(serializeProject(alarm()));
  const wire = state.wires.find(w => w.to[1] === 'A0');
  const result = solve(state, {});
  for (const point of [{kind:'wire',wire},{kind:'pin',id:'temp',pin:'OUT'},{kind:'pin',id:'uno',pin:'A0'}]) {
    assert.equal(readMeasurement(state,result,{},true,point).text, '0.720 V · ADC 147');
  }
  assert.equal(readInput(state,'uno',14,'analog'),147);
  assert.match(connectionError(state,['temp','OUT'],['uno','D3']),/A0/);
  assert.match(connectionError(state,['uno','3V3'],['temp','VCC']),/already/);
  state.parts.find(p => p.id === 'temp').props.temperatureC = 400;
  assert.throws(() => migrateProject(state), /temperatureC/);
});

test('missing power, mixed supplies and missing buzzer return cannot turn on loads', () => {
  for (const pin of ['VCC','GND']) {
    const state = alarm();
    state.wires = state.wires.filter(w => !(w.to[0] === 'temp' && w.to[1] === pin));
    assert.equal(readInput(state,'uno',14,'analog'),0);
    assert.equal(solve(state,{}).sensors.temp.powered,false);
  }
  const state = alarm();
  state.parts.push({type:'arduino',id:'other'});
  assert.match(connectionError(state,['temp','OUT'],['other','A1']),/supplying/);
  state.wires = state.wires.filter(w => w.to[0] !== 'alarm' || w.to[1] !== 'GND');
  assert.equal(solve(state,{uno:{8:1}}).active.alarm,false);
});

test('two axes and a powered digital sensor work independently', () => {
  const state = {parts:[{id:'uno',type:'arduino'},{id:'stick',type:'joystick',props:{x:100}},
    {id:'motion',type:'pir',props:{motion:1}}],wires:[]};
  const link = (from,to) => {
    assert.equal(connectionError(state,from,to),null);
    state.wires.push({from,to});
  };
  for (const id of ['stick','motion']) {
    link(['uno','3V3'],[id,'VCC']);
    link([id,'GND'],['uno','GND']);
  }
  link(['stick','X'],['uno','A4']);
  link(['stick','Y'],['uno','A5']);
  link(['motion','OUT'],['uno','D5']);
  assert.equal(readInput(state,'uno',18,'analog'),675);
  assert.equal(readInput(state,'uno',19,'analog'),337);
  assert.equal(readInput(state,'uno',18),1);
  assert.equal(readInput(state,'uno',19),0);
  assert.equal(readInput(state,'uno',5),1);
  assert.match(connectionError(state,['stick','Y'],['uno','A4']),/already/);
  state.parts[2].props.motion=0;
  assert.equal(readInput(state,'uno',5),0);
});
