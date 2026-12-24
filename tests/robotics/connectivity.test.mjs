import {test} from 'node:test';
import assert from 'node:assert/strict';
import {addPart,encodeProject} from '../../dist/robotics/component-project.mjs';
import {parseConnectedProject,encodeConnectedProject,validateWires,edgeKey,connectedNets,exportConnectivity,loadConnectedProject,storeConnectedProject} from '../../dist/robotics/connectivity.mjs';
const parts=addPart(addPart([],'battery'),'driver');
const wire={from:{part:'p1',port:'+'},to:{part:'p2',port:'VIN'}};
test('legacy migration and connected project roundtrip, topology export',()=>{
  assert.deepEqual(parseConnectedProject(encodeProject(parts)),{parts,wires:[]});
  assert.deepEqual(parseConnectedProject(encodeConnectedProject(parts,[wire])),{parts,wires:[wire]});
  assert.deepEqual(parseConnectedProject({format:'fluxbench-robot-design-v2',parts,wires:[wire]}),{parts,wires:[wire]});
  assert.equal(JSON.parse(encodeConnectedProject(parts,[wire])).format,'fluxbench-robot-design-v3');
  const storage=new Map(),api={getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)};
  assert.equal(storeConnectedProject(api,parts,[wire]),true);
  assert.deepEqual(loadConnectedProject(api),{parts,wires:[wire]});
  const graph=exportConnectivity(parts,[wire]);
  assert.equal(graph.nets.length,1);assert.equal(graph.nets[0].kind,'supply');
  assert.equal(graph.bom.length,2);
  assert.equal(graph.components[0].terminals[0].connected,true);
  assert.equal(graph.components[0].terminals[1].connected,false);
});
test('rejects invalid endpoints, duplicate edges, extra fields, and malformed project',()=>{
  for(const wires of [[wire,wire],[wire,{from:wire.to,to:wire.from}],[{from:wire.from,to:{part:'p2',port:'GND'}}],[{from:wire.from,to:{part:'p9',port:'VIN'}}],[{from:wire.from,to:{part:'p2',port:'VIN',extra:true}}],[{...wire,extra:true}],[{from:wire.from,to:wire.from}]]){
    assert.throws(()=>validateWires(parts,wires));
  }
  assert.throws(()=>parseConnectedProject({...JSON.parse(encodeConnectedProject(parts,[wire])),extra:true}));
});

test('branching and chaining produce deterministic connected nets with independent wire identities',()=>{
  const project=addPart(addPart(parts,'controller'),'controller');
  const make=(from,fp,to,tp)=>({from:{part:from,port:fp},to:{part:to,port:tp}});
  const wires=[wire,make('p1','+','p3','POWER'),make('p3','POWER','p4','POWER'),
    make('p1','-','p2','GND'),make('p2','GND','p3','GND'),make('p3','SIGNAL-1','p2','L-CTRL-1')];
  const nets=connectedNets(project,wires);
  assert.equal(nets.length,3);
  const supply=nets.find(n=>n.kind==='supply');
  assert.deepEqual(supply.endpoints.map(e=>e.part),['p1','p2','p3','p4']);
  const reverse=wires.map(w=>({from:w.to,to:w.from})).reverse();
  assert.deepEqual(connectedNets(project,reverse),nets);
  assert.deepEqual(parseConnectedProject(encodeConnectedProject(project,wires)),{parts:project,wires});
  assert.throws(()=>parseConnectedProject({format:'fluxbench-robot-design-v2',parts:project,wires}),/Legacy v2/);
  const exportGraph=exportConnectivity(project,wires);
  assert.equal(exportGraph.format,'fluxbench-robot-connectivity-v2');
  assert.equal(exportGraph.wires.length,wires.length);
  assert.equal(new Set(exportGraph.wires.map(w=>w.id)).size,wires.length);
  assert.equal(exportGraph.wires[1].netId,supply.id);
  const removed=wires.filter(w=>edgeKey(w)!==edgeKey(wires[1]));
  const split=connectedNets(project,removed).filter(n=>n.kind==='supply');
  assert.deepEqual(split.map(n=>n.endpoints.map(e=>e.part)),[['p1','p2'],['p3','p4']]);
  const cycle=[...wires,make('p4','POWER','p2','VIN')];
  assert.deepEqual(connectedNets(project,cycle),nets);
  assert.throws(()=>validateWires(project,[make('p3','SIGNAL-1','p3','SIGNAL-2')]),/distinct components/);
  assert.throws(()=>validateWires(project,[make('p3','SIGNAL-1','p2','L-A')]),/same type/);
  assert.throws(()=>validateWires(project,[...wires,{from:wire.to,to:wire.from}]),/already exists/);
});
