import {test} from 'node:test';
import assert from 'node:assert/strict';
import {emptyLayout,parseLayout,encodeLayout,clampPose,loadSavedLayout,storeLayout,layoutStorageKey} from '../../dist/robotics/assembly-layout.mjs';

test('layout stores six independent editable poses and round trips exactly',()=>{
  const layout=emptyLayout();layout.battery.x=31.2;layout.driver.y=17;layout.sensor.yaw=45;
  assert.equal(layout.controller.x,0);
  assert.deepEqual(parseLayout(encodeLayout(layout)),layout);
  const map=new Map(),storage={getItem:k=>map.get(k),setItem:(k,v)=>map.set(k,v)};
  assert.deepEqual(loadSavedLayout(storage),emptyLayout());
  assert.equal(storeLayout(storage,layout),true);assert.deepEqual(loadSavedLayout(storage),layout);
  map.set(layoutStorageKey,'{}');assert.deepEqual(loadSavedLayout(storage),emptyLayout());
});
test('bounded snap and strict validation reject malformed imports',()=>{
  assert.deepEqual(clampPose({x:3,z:-18,y:102,yaw:-170},true),{x:5,z:-20,y:100,yaw:-165});
  assert.throws(()=>clampPose({x:Infinity,z:0,y:0,yaw:0}));
  const valid=JSON.parse(encodeLayout(emptyLayout()));
  for(const bad of [{...valid,format:'other'},{...valid,parts:{...valid.parts,extra:{}}},{...valid,parts:{...valid.parts,battery:{x:'10',y:0,z:0,yaw:0}}},{...valid,parts:{...valid.parts,battery:{x:201,y:0,z:0,yaw:0}}},{...valid,parts:{...valid.parts,battery:{x:1.123,y:0,z:0,yaw:0}}}])assert.throws(()=>parseLayout(bad));
  assert.equal(storeLayout({setItem(){throw Error('disabled')}},emptyLayout()),false);
});
