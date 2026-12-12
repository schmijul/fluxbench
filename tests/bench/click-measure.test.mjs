import test from 'node:test';
import assert from 'node:assert/strict';
import {connectionError,solve} from '../../dist/data.js';
import {readMeasurement} from '../../dist/bench/measurement.js';
import {readDigitalPin} from '../../dist/bench/logic.js';
import {routeMetrics, projectRoutePoint, pointAlongRoute, quadraticPoints, cubicPoints} from '../../dist/bench/measure-route.js';

const part = (id, type, props = {}) => ({id, type, props});
const coax = (id, a, ap, b, bp, lengthM = 5, lossPerM = 2) => ({
  id, from:[a,ap], to:[b,bp], lengthM, lossPerM,
});
const pin = (id, name) => ({kind:'pin',id,pin:name});
const edge = (wire, fraction=.5) => ({kind:'wire',wire,fraction});
const bench = (parts, wires) => ({parts,wires});
const probe = (state, point, outputs={}, running=true) => readMeasurement(state, solve(state, outputs), outputs, running, point);

test('RF cable uses solver energy and the configured loss not canvas distance', () => {
  const inCable = coax('in','tx','TX','bpf','IN');
  const outCable = coax('out','bpf','OUT','rx','RX',3,2);
  const state = bench([part('tx','usrp',{txPower:-15}), part('bpf','rfFilter'), part('rx','usrp')],
    [inCable,outCable]);
  assert.deepEqual([0,.25,.5,1].map(f => probe(state, edge(inCable,f)).value), [-15,-17.5,-20,-25]);
  assert.equal(probe(state,pin('bpf','IN')).value,-25);
  assert.equal(probe(state,pin('bpf','OUT')).value,-26);
  assert.equal(probe(state,edge(outCable,.5)).value,-29);
  assert.equal(probe(state,pin('rx','RX')).value, solve(state).received.rx);
  assert.equal(probe(state,pin('rx','RX')).value,-32);
  assert.equal(probe(state,pin('rx','TX')).value,0);
  assert.equal(probe(state,edge(outCable),{},false).status,'stopped');
  state.wires.pop();
  assert.equal(probe(state,edge(outCable)).status,'removed');
  assert.equal(probe(state,pin('rx','RX')).status,'no-signal');
});

test('disabled amplifier has input power but no output power', () => {
  const input = coax('in','tx','TX','amp','IN');
  const output = coax('out','amp','OUT','rx','RX');
  const state = bench([part('tx','usrp'),part('amp','amp',{enabled:0}),part('rx','usrp')], [input,output]);
  assert.equal(probe(state,edge(input)).value,-5);
  assert.equal(probe(state,pin('amp','IN')).value,-10);
  assert.equal(probe(state,pin('amp','OUT')).status,'no-signal');
  assert.equal(probe(state,edge(output)).status,'no-signal');
  assert.equal(probe(state,pin('rx','RX')).status,'no-signal');
});

test('rejected duplicates, conflicting RF inputs and cycles never inherit a measurement', () => {
  const input = coax('same-id','tx','TX','bpf','IN');
  const duplicate = {...input};
  const secondSource = coax('conflict','alternate','TX','bpf','IN');
  const onward = coax('onward','bpf','OUT','amp','IN');
  const cycle = coax('cycle','amp','OUT','bpf','IN');
  const state = bench([part('tx','usrp'),part('alternate','usrp'),part('bpf','rfFilter'),part('amp','amp',{enabled:1})],
    [input,duplicate,secondSource,onward,cycle]);
  assert.equal(probe(state,edge(input)).value,-5);
  assert.equal(probe(state,edge(duplicate)).status,'no-signal');
  assert.equal(probe(state,edge(secondSource)).status,'no-signal');
  assert.equal(probe(state,edge(cycle)).status,'no-signal');

  // Accept the cycle-closing test by topology rather than multiple-input shorthand.
  const forward = coax('forward','split','OUT1','bpf','IN');
  const backward = coax('backward','bpf','OUT','split','IN');
  const closed = bench([part('split','splitter'),part('bpf','rfFilter')],[forward,backward]);
  assert.match(solve(closed).warnings.join(' '),/cycle/i);
  assert.equal(probe(closed,edge(backward)).status,'no-signal');
});

test('GPIO preview reports logic, not applied voltage, without inventing driver states', () => {
  const signal = coax('digital','uno','D13','led','A');
  const gnd = coax('ground','uno','GND','led','K');
  const state = bench([part('uno','arduino'),part('led','led')],[signal,gnd]);
  assert.equal(probe(state,edge(signal),{uno:{13:1}}).text,'HIGH');
  assert.equal(probe(state,pin('led','A'),{uno:{13:0}}).text,'LOW');
  assert.equal(probe(state,edge(signal),{uno:{12:1}}).status,'undriven');
  assert.equal(probe(state,edge(gnd),{uno:{13:1}}).status,'unsupported');
  assert.equal(probe(state,pin('uno','5V'),{uno:{13:1}}).status,'unsupported');
  state.wires = [gnd];
  assert.equal(probe(state,pin('led','A'),{uno:{13:1}}).status,'undriven');
});

test('click position is normalized cumulative from → to arclength', () => {
  const route = routeMetrics([{x:0,y:0},{x:0,y:0},{x:100,y:0},{x:100,y:50}]);
  assert.equal(projectRoutePoint(route,{x:104,y:25}).fraction,125/150);
  assert.equal(projectRoutePoint(route,{x:104,y:25}).distance,4);
  assert.deepEqual(pointAlongRoute(route,.5),{x:75,y:0});
  assert.deepEqual(pointAlongRoute(route,1),{x:100,y:50});
  assert.deepEqual(quadraticPoints({x:0,y:0},{x:10,y:0},{x:10,y:10}).at(-1),{x:10,y:10});
  assert.deepEqual(cubicPoints({x:0,y:0},{x:10,y:0},{x:10,y:10},{x:0,y:10}).at(-1),{x:0,y:10});
});

test('opposing digital drives are ambiguous at the pin and its connected incoming wires', () => {
  const a = coax('a','uno','D13','led','A'), b = coax('b','uno2','D13','led','A');
  const aGround = coax('ag','uno','GND','led','K'), bGround = coax('bg','uno2','GND','led','K');
  const parts = [part('uno','arduino'),part('uno2','arduino'),part('led','led')];
  for (const order of [[a,b], [b,a]]) {
    const state = bench(parts, []);
    for (const wire of [...order,aGround,bGround]) {
      assert.equal(connectionError(state,wire.from,wire.to),null);
      state.wires.push(wire);
    }
    const outputs = {uno:{13:1},uno2:{13:0}};
    for (const target of [edge(a), edge(b), pin('led','A')]) assert.equal(probe(state,target,outputs).status,'conflict');
    assert.equal(readDigitalPin(state,outputs,'led','A').status,'conflict');
    assert.equal(solve(state,outputs).active.led,false);
    assert.match(solve(state,outputs).warnings.join(' '),/anode has conflicting drives/i);
    assert.equal(probe(state,edge(a),{uno:{13:1},uno2:{13:1}}).status,'high');
    assert.equal(probe(state,edge(b),{uno:{13:1}}).status,'undriven');
    assert.equal(solve(state,{uno:{13:1}}).active.led,true);
    assert.equal(solve(state,{}).active.led,false);
  }
});

test('amplifier EN uses the same resolved GPIO signal and requires ground', () => {
  const a = coax('a','uno','D13','amp','EN'), b = coax('b','uno2','D13','amp','EN');
  const ground = coax('ground','uno','GND','amp','GND');
  const inCable = coax('in','tx','TX','amp','IN');
  const outCable = coax('out','amp','OUT','rx','RX');
  const parts = [part('uno','arduino'),part('uno2','arduino'),part('amp','amp',{enabled:1}),part('tx','usrp'),part('rx','usrp')];
  for (const order of [[a,b], [b,a]]) {
    const state = bench(parts,[inCable,outCable,...order,ground]);
    const outputs = {uno:{13:1},uno2:{13:0}};
    assert.equal(readDigitalPin(state,outputs,'amp','EN').status,'conflict');
    assert.equal(probe(state,pin('amp','EN'),outputs).status,'conflict');
    assert.equal(solve(state,outputs).received.rx,null);
    assert.match(solve(state,outputs).warnings.join(' '),/EN has conflicting drives/i);
    assert.equal(solve(state,{uno:{13:1}}).received.rx,0);
    assert.equal(solve(state,{uno:{13:0}}).received.rx,null);
    assert.match(solve(state,{}).warnings.join(' '),/EN is undriven/i);
    assert.equal(solve(state,{}).received.rx,null);
    state.wires.pop();
    assert.equal(solve(state,{uno:{13:1}}).received.rx,null);
    assert.match(solve(state,{uno:{13:1}}).warnings.join(' '),/common ground is missing/i);
  }
});
