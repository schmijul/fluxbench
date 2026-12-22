import {test} from 'node:test';
import assert from 'node:assert/strict';
import {addPart,encodeProject} from '../../dist/robotics/component-project.mjs';
import {parseConnectedProject,encodeConnectedProject,validateWires,exportConnectivity,loadConnectedProject,storeConnectedProject} from '../../dist/robotics/connectivity.mjs';
const parts=addPart(addPart([],'battery'),'driver');
const wire={from:{part:'p1',port:'+'},to:{part:'p2',port:'VIN'}};
test('legacy migration and connected project roundtrip, topology export',()=>{
  assert.deepEqual(parseConnectedProject(encodeProject(parts)),{parts,wires:[]});
  assert.deepEqual(parseConnectedProject(encodeConnectedProject(parts,[wire])),{parts,wires:[wire]});
  const storage=new Map(),api={getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)};
  assert.equal(storeConnectedProject(api,parts,[wire]),true);
  assert.deepEqual(loadConnectedProject(api),{parts,wires:[wire]});
  const graph=exportConnectivity(parts,[wire]);
  assert.equal(graph.nets.length,1);assert.equal(graph.nets[0].kind,'supply');
  assert.equal(graph.bom.length,2);
  assert.equal(graph.components[0].terminals[0].connected,true);
  assert.equal(graph.components[0].terminals[1].connected,false);
});
test('rejects invalid endpoints, duplicate occupied pins, extra fields, and malformed project',()=>{
  for(const wires of [[wire,wire],[{from:wire.from,to:{part:'p2',port:'GND'}}],[{from:wire.from,to:{part:'p9',port:'VIN'}}],[{from:wire.from,to:{part:'p2',port:'VIN',extra:true}}],[{...wire,extra:true}],[{from:wire.from,to:wire.from}]]){
    assert.throws(()=>validateWires(parts,wires));
  }
  assert.throws(()=>parseConnectedProject({...JSON.parse(encodeConnectedProject(parts,[wire])),extra:true}));
});
