import test from 'node:test';
import assert from 'node:assert/strict';
import {createSimulation,runScenario} from '../../dist/robotics/model.mjs';
test('faults have distinct electrical and mechanical outcomes; replay is deterministic', () => {
  const nominal=runScenario();
  const weak=runScenario({fault:'weak-battery'});
  const open=runScenario({fault:'left-sensor-open'});
  assert.deepEqual(runScenario(),nominal);
  assert.ok(Math.abs(nominal.frames.at(-1).y)<.012);
  assert.ok(weak.frames[0].voltage<nominal.frames[0].voltage-1);
  assert.ok(weak.frames.at(-1).x<nominal.frames.at(-1).x-.2);
  assert.ok(open.frames.every(f=>f.leftSensor===0));
  assert.ok(Math.abs(open.frames.at(-1).y)>.3);
});
test('controller sees fresh sensors and controls wheel duty; trace follows deterministic time', () => {
  const samples=[];
  const sim=createSimulation({controller:f=>{ samples.push(f); return {left:.5,right:.3}; }});
  sim.step(); sim.step();
  assert.equal(samples[1].timeUs,10000);
  assert.ok(samples[1].voltage<6);
  assert.ok(samples[1].leftCurrent>samples[1].rightCurrent);
  assert.deepEqual(runScenario({steps:2}).traces.filter(t=>t.source==='battery').map(t=>[t.timeUs,t.unit]),[[10000,'V'],[20000,'V']]);
});
test('surface drag and payload affect the same plant used by the browser', () => {
  const clean=runScenario();
  const carpet=runScenario({surface:'carpet'});
  const heavy=runScenario({payload:'heavy'});
  assert.ok(carpet.frames.at(-1).x<clean.frames.at(-1).x-.1);
  assert.ok(carpet.frames.at(-1).leftCurrent>clean.frames.at(-1).leftCurrent);
  assert.ok(heavy.frames[4].x<clean.frames[4].x);
});
