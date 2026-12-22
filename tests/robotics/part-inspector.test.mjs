import test from 'node:test';
import assert from 'node:assert/strict';
import {runScenario} from '../../dist/robotics/model.mjs';
import {inspectPart,partNames} from '../../dist/robotics/part-inspector.mjs';

test('inspection values are the actual simulation frame, including a weak battery',()=>{
 const nominal=runScenario({steps:1}).frames[0], weak=runScenario({steps:1,fault:'weak-battery'}).frames[0];
 const value=frame=>Object.fromEntries(inspectPart('battery',frame,{fault:'weak-battery'}).rows)['Terminal voltage'];
 assert.equal(value(nominal),nominal.voltage.toFixed(2)+' V');assert.equal(value(weak),weak.voltage.toFixed(2)+' V');assert.notEqual(value(nominal),value(weak));
 assert.equal(Object.fromEntries(inspectPart('motor-left',weak).rows).Current,weak.leftCurrent.toFixed(2)+' A');
 assert.equal(Object.fromEntries(inspectPart('motor-right',weak).rows).Current,weak.rightCurrent.toFixed(2)+' A');
});
test('sensor fault and unmodeled harness remain explicit',()=>{
 const frame=runScenario({steps:1,fault:'left-sensor-open'}).frames[0];
 assert.equal(Object.fromEntries(inspectPart('sensor',frame,{fault:'left-sensor-open'}).rows)['Left connection'],'Disconnected');
 assert.equal(Object.fromEntries(inspectPart('harness',frame).rows)['Electrical harness'],'Not solved');
 assert.equal(Object.fromEntries(inspectPart('controller',frame,{replay:false}).rows)['Control source'],'Behavioral');
 assert.equal(Object.fromEntries(inspectPart('controller',frame,{replay:true}).rows)['Control source'],'Compiled replay');
 for(const id of Object.keys(partNames))assert.ok(inspectPart(id,frame).rows.length>0);
});
