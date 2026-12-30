import {catalog,parseProject,projectFormat,projectStorageKey} from './component-project.mjs';

// Coordinates are metres, relative to the stock component pivot before the
// catalog template is recentered. Generic terminals, not manufacturer pinouts.
const port=(id,kind,position)=>Object.freeze({id,kind,position:Object.freeze(position)});
const motor=side=>[port('A','motor',[-.013,.009,-side*.026]),port('B','motor',[-.008,.009,-side*.026])];
export const terminals=Object.freeze(Object.fromEntries(Object.entries({
  chassis:[],battery:[port('+','supply',[.0285,.019,.028]),port('-','ground',[.0285,.019,.023])],
  driver:[port('VIN','supply',[-.0135,.0072,-.011]),port('GND','ground',[-.0085,.0072,-.011]),port('L-A','motor',[.004,.0072,.011]),port('L-B','motor',[.009,.0072,.011]),port('R-A','motor',[.004,.0072,-.011]),port('R-B','motor',[.009,.0072,-.011]),port('L-CTRL-1','signal',[-.019,.00725,.0134]),port('L-CTRL-2','signal',[-.01646,.00725,.0134]),port('R-CTRL-1','signal',[-.01392,.00725,.0134]),port('R-CTRL-2','signal',[-.01138,.00725,.0134])],
  controller:[port('SIGNAL-1','signal',[-.028,.00725,-.022]),port('SIGNAL-2','signal',[-.02546,.00725,-.022]),port('SIGNAL-3','signal',[-.02292,.00725,-.022]),port('SIGNAL-4','signal',[-.02038,.00725,-.022]),port('POWER','supply',[-.028,.00725,.022]),port('GND','ground',[-.02546,.00725,.022])],
  sensor:[port('SIGNAL-1','signal',[-.009,.00725,-.004]),port('SIGNAL-2','signal',[-.00646,.00725,-.004])],
  'motor-left':motor(1),'motor-right':motor(-1)
}).map(([type,list])=>[type,Object.freeze(list)])));
export const connectedFormat='fluxbench-robot-design-v3';
const legacyConnectedFormat='fluxbench-robot-design-v2';
const exact=(obj,keys)=>obj&&typeof obj==='object'&&!Array.isArray(obj)&&Object.keys(obj).length===keys.length&&keys.every(k=>Object.hasOwn(obj,k));
export const endpointKey=e=>e.part+'/'+e.port;
export const edgeKey=w=>[endpointKey(w.from),endpointKey(w.to)].sort().join('|');
export function getTerminal(parts,e){
  if(!exact(e,['part','port'])||typeof e.part!=='string'||typeof e.port!=='string')throw Error('Invalid wire endpoint.');
  const p=parts.find(p=>p.id===e.part),t=p&&terminals[p.type]?.find(t=>t.id===e.port);
  if(!t)throw Error('Unknown wire endpoint.');
  return t;
}
export function validateWires(parts,wires){
  if(!Array.isArray(wires)||wires.length>64)throw Error('Invalid wire list.');
  const edges=new Set();
  return wires.map(w=>{
    if(!exact(w,['from','to']))throw Error('Invalid wire.');
    const a=getTerminal(parts,w.from),b=getTerminal(parts,w.to),key=edgeKey(w);
    if(w.from.part===w.to.part||a.kind!==b.kind)throw Error('Connect terminals on distinct components of the same type.');
    if(edges.has(key))throw Error('This wire already exists.');
    edges.add(key);
    return {from:{...w.from},to:{...w.to}};
  });
}
export function parseConnectedProject(source){
  const data=typeof source==='string'?JSON.parse(source):source;
  if(data?.format===projectFormat)return {parts:parseProject(data),wires:[]};
  if(!exact(data,['format','parts','wires'])||![legacyConnectedFormat,connectedFormat].includes(data.format))throw Error('Invalid design project.');
  const parts=parseProject({format:projectFormat,parts:data.parts});
  const wires=validateWires(parts,data.wires);
  if(data.format===legacyConnectedFormat){
    const endpoints=wires.flatMap(w=>[endpointKey(w.from),endpointKey(w.to)]);
    if(new Set(endpoints).size!==endpoints.length)throw Error('Legacy v2 projects require one wire per terminal. Save branched projects as v3.');
  }
  return {parts,wires};
}
export function encodeConnectedProject(parts,wires){return JSON.stringify({format:connectedFormat,parts,wires:validateWires(parts,wires)})}
export function loadConnectedProject(storage){try{return parseConnectedProject(storage.getItem(projectStorageKey))}catch{return {parts:[],wires:[]}}}
export function storeConnectedProject(storage,parts,wires){try{storage.setItem(projectStorageKey,encodeConnectedProject(parts,wires));return true}catch{return false}}
// Every connected component of the validated undirected wire graph is a net.
// Count only explicit wire edges: geometric crossings are not junctions.
export function connectedNets(parts,wires){
  const checked=validateWires(parts,wires),neighbors=new Map(),endpoints=new Map();
  for(const {from,to} of checked){
    const a=endpointKey(from),b=endpointKey(to);
    for(const [key,other,endpoint] of [[a,b,from],[b,a,to]]){
      endpoints.set(key,endpoint);
      if(!neighbors.has(key))neighbors.set(key,new Set());
      neighbors.get(key).add(other);
    }
  }
  const seen=new Set(),nets=[];
  for(const root of [...neighbors.keys()].sort()){
    if(seen.has(root))continue;
    const stack=[root],keys=[];seen.add(root);
    while(stack.length){
      const key=stack.pop();keys.push(key);
      for(const neighbor of neighbors.get(key))if(!seen.has(neighbor)){seen.add(neighbor);stack.push(neighbor)}
    }
    nets.push({id:'n'+(nets.length+1),kind:getTerminal(parts,endpoints.get(root)).kind,
      endpoints:keys.sort().map(key=>({...endpoints.get(key)}))});
  }
  return nets;
}
export function exportConnectivity(parts,wires){
  const checked=validateWires(parts,wires),used=new Set(checked.flatMap(w=>[endpointKey(w.from),endpointKey(w.to)]));
  const nets=connectedNets(parts,checked),netByEnd=new Map(nets.flatMap(n=>n.endpoints.map(e=>[endpointKey(e),n.id])));
  return {format:'fluxbench-robot-connectivity-v2',scope:'Generic illustrative terminal roles and connected nets; topology only, not pinout or electrical simulation.',
    components:parts.map(p=>({id:p.id,type:p.type,name:catalog[p.type],terminals:terminals[p.type].map(({id,kind})=>({id,kind,connected:used.has(p.id+'/'+id)}))})),
    bom:Object.entries(catalog).map(([type,name])=>({type,name,quantity:parts.filter(p=>p.type===type).length})).filter(p=>p.quantity),
    nets,
    wires:checked.map(w=>({id:edgeKey(w),netId:netByEnd.get(endpointKey(w.from)),...w}))};
}
