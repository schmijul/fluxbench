import {test} from 'node:test';
import assert from 'node:assert/strict';
import {catalog,addPart,emptyProject,parseProject,encodeProject,maxParts,loadSavedProject,storeProject,projectStorageKey} from '../../dist/robotics/component-project.mjs';

test('a blank project can place distinct instances of the same stock component and round trip',()=>{
  let project=emptyProject();
  assert.deepEqual(parseProject(encodeProject(project)),[]);
  project=addPart(addPart(project,'battery'),'battery');
  assert.equal(project.length,2);
  assert.notEqual(project[0].id,project[1].id);
  assert.notDeepEqual(project[0].pose,project[1].pose);
  assert.deepEqual(parseProject(encodeProject(project)),project);
  project[0].pose.x=1.2;assert.notEqual(project[1].pose.x,1.2);
  const map=new Map(),storage={getItem:k=>map.get(k),setItem:(k,v)=>map.set(k,v)};
  assert.deepEqual(loadSavedProject(storage),[]);
  assert.equal(storeProject(storage,project),true);
  assert.deepEqual(loadSavedProject(storage),project);
  map.set(projectStorageKey,'{}');assert.deepEqual(loadSavedProject(storage),[]);
  assert.equal(Object.keys(catalog).length,7);
});
test('catalog schema rejects duplicate id, unsupported type, invalid precision, oversized and stock-layout JSON',()=>{
  const project=addPart(emptyProject(),'battery'), data=JSON.parse(encodeProject(project)),p=data.parts[0];
  for(const bad of [{...data,parts:[p,p]},{...data,parts:[{...p,type:'harness'}]},{...data,parts:[{...p,type:['battery']}]},{...data,parts:[{...p,pose:{...p.pose,x:0.123}}]},{...data,parts:[{...p,id:'__proto__'}]},{...data,parts:Array(maxParts+1).fill(p)},{...data,format:'fluxbench-assembly-layout-v1'},{...data,extra:1}]){
    assert.throws(()=>parseProject(bad));
  }
  assert.throws(()=>addPart(project,'harness'));
  assert.throws(()=>addPart(Array(maxParts).fill(p),'battery'));
});
