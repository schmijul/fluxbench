import {catalog,parseProject,projectFormat,projectStorageKey} from './component-project.mjs';

// Coordinates are metres, relative to the stock component pivot before the
// catalog template is recentered. Generic terminals, not manufacturer pinouts.
const port=(id,kind,position)=>Object.freeze({id,kind,position:Object.freeze(position)});
const motor=side=>[port('A','motor',[-.013,.009,-side*.026]),port('B','motor',[-.008,.009,-side*.026])];
export const terminals=Object.freeze(Object.fromEntries(Object.entries({
  chassis:[],battery:[port('+','supply',[.0285,.019,.028]),port('-','ground',[.0285,.019,.023])],
  driver:[port('VIN','supply',[-.0135,.0072,-.011]),port('GND','ground',[-.0085,.0072,-.011]),port('L-A','motor',[.004,.0072,.011]),port('L-B','motor',[.009,.0072,.011]),port('R-A','motor',[.004,.0072,-.011]),port('R-B','motor',[.009,.0072,-.011])],
  controller:[port('SIGNAL-1','signal',[-.028,.00725,-.022]),port('SIGNAL-2','signal',[-.02546,.00725,-.022])],
  sensor:[port('SIGNAL-1','signal',[-.009,.00725,-.004]),port('SIGNAL-2','signal',[-.00646,.00725,-.004])],
  'motor-left':motor(1),'motor-right':motor(-1)
}).map(([type,list])=>[type,Object.freeze(list)])));
export const connectedFormat='fluxbench-robot-design-v2';
const exact=(obj,keys)=>obj&&typeof obj==='object'&&!Array.isArray(obj)&&Object.keys(obj).length===keys.length&&keys.every(k=>Object.hasOwn(obj,k));
export const endpointKey=e=>e.part+'/'+e.port;
export function getTerminal(parts,e){
  if(!exact(e,['part','port'])||typeof e.part!=='string'||typeof e.port!=='string')throw Error('Invalid wire endpoint.');
  const p=parts.find(p=>p.id===e.part),t=p&&terminals[p.type]?.find(t=>t.id===e.port);
  if(!t)throw Error('Unknown wire endpoint.');
  return t;
}
export function validateWires(parts,wires){
  if(!Array.isArray(wires)||wires.length>64)throw Error('Invalid wire list.');
  const used=new Set();
  return wires.map(w=>{
    if(!exact(w,['from','to']))throw Error('Invalid wire.');
    const a=getTerminal(parts,w.from),b=getTerminal(parts,w.to),ak=endpointKey(w.from),bk=endpointKey(w.to);
    if(w.from.part===w.to.part||a.kind!==b.kind||used.has(ak)||used.has(bk))throw Error('Connect distinct, unused terminals of the same type.');
    used.add(ak);used.add(bk);
    return {from:{...w.from},to:{...w.to}};
  });
}
export function parseConnectedProject(source){
  const data=typeof source==='string'?JSON.parse(source):source;
  if(data?.format===projectFormat)return {parts:parseProject(data),wires:[]};
  if(!exact(data,['format','parts','wires'])||data.format!==connectedFormat)throw Error('Invalid design project.');
  const parts=parseProject({format:projectFormat,parts:data.parts});
  return {parts,wires:validateWires(parts,data.wires)};
}
export function encodeConnectedProject(parts,wires){return JSON.stringify({format:connectedFormat,parts,wires:validateWires(parts,wires)})}
export function loadConnectedProject(storage){try{return parseConnectedProject(storage.getItem(projectStorageKey))}catch{return {parts:[],wires:[]}}}
export function storeConnectedProject(storage,parts,wires){try{storage.setItem(projectStorageKey,encodeConnectedProject(parts,wires));return true}catch{return false}}
export function exportConnectivity(parts,wires){
  const checked=validateWires(parts,wires),used=new Set(checked.flatMap(w=>[endpointKey(w.from),endpointKey(w.to)]));
  return {format:'fluxbench-robot-connectivity-v1',scope:'Generic illustrative point-to-point terminals; topology only, not pinout or electrical simulation.',
    components:parts.map(p=>({id:p.id,type:p.type,name:catalog[p.type],terminals:terminals[p.type].map(({id,kind})=>({id,kind,connected:used.has(p.id+'/'+id)}))})),
    bom:Object.entries(catalog).map(([type,name])=>({type,name,quantity:parts.filter(p=>p.type===type).length})).filter(p=>p.quantity),
    nets:checked.map((w,i)=>({id:'n'+(i+1),kind:getTerminal(parts,w.from).kind,endpoints:[w.from,w.to]}))};
}
