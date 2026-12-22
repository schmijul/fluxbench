import test from 'node:test';
import assert from 'node:assert/strict';
import {drawModel,sizes} from '../../dist/models.js';

test('new wired circuit parts have visible, dimensioned geometry',()=>{
  for(const type of ['resistor','capacitor','dcSource']){
    const primitives=[];
    const graphics=Object.fromEntries(['box','disc','line','label','cylinder'].map(name=>[name,(...args)=>primitives.push([name,...args])]));
    assert.ok(sizes[type].every(value=>Number.isFinite(value)&&value>0));
    drawModel(type,graphics);
    assert.ok(primitives.some(p=>p[0]==='box'),`${type} must render a body`);
    assert.ok(primitives.length>=3,`${type} must render detail and terminals`);
  }
});
