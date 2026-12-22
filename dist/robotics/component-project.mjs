import {validPose,clampPose} from './assembly-layout.mjs';

export const catalog = Object.freeze({
  chassis:'Chassis with passive caster',controller:'Arduino Uno board',driver:'Motor driver',
  battery:'Battery pack',sensor:'Optical line sensor','motor-left':'Left motor and wheel','motor-right':'Right motor and wheel'
});
export const projectFormat='fluxbench-robot-design-v1';
export const projectStorageKey='fluxbench.robotics.project.v1';
export const maxParts=32;
export const emptyProject=()=>[];
const exact=(obj,keys)=>obj&&typeof obj==='object'&&!Array.isArray(obj)&&Object.keys(obj).length===keys.length&&keys.every(k=>Object.hasOwn(obj,k));
export function parseProject(source){
  const data=typeof source==='string'?JSON.parse(source):source;
  if(!exact(data,['format','parts'])||data.format!==projectFormat||!Array.isArray(data.parts)||data.parts.length>maxParts)throw Error('Invalid design project.');
  const ids=new Set();
  return data.parts.map(p=>{
    if(!exact(p,['id','type','pose'])||typeof p.id!=='string'||!/^p[1-9][0-9]{0,3}$/.test(p.id)||ids.has(p.id)||typeof p.type!=='string'||!Object.hasOwn(catalog,p.type)||!validPose(p.pose))throw Error('Invalid design project.');
    ids.add(p.id);return {id:p.id,type:p.type,pose:{...p.pose}};
  });
}
export const encodeProject=parts=>JSON.stringify({format:projectFormat,parts});
export function addPart(parts,type){
  if(typeof type!=='string'||!Object.hasOwn(catalog,type)||parts.length>=maxParts)throw Error('Component limit reached or invalid type.');
  let n=1;while(parts.some(p=>p.id==='p'+n))n++;
  // Place at the first unoccupied origin in a small arrangement of insertion slots.
  const slots=[{x:0,z:0}];for(const z of [-100,0,100])for(const x of [-150,-75,0,75,150])if(x||z)slots.push({x,z});
  const slot=slots.find(s=>!parts.some(p=>Math.abs(p.pose.x-s.x)<40&&Math.abs(p.pose.z-s.z)<40))||{x:0,z:0};
  return [...parts,{id:'p'+n,type,pose:clampPose({...slot,y:0,yaw:0})}];
}
export const loadSavedProject=storage=>{try{return parseProject(storage.getItem(projectStorageKey))}catch{return emptyProject()}};
export function storeProject(storage,parts){try{storage.setItem(projectStorageKey,encodeProject(parts));return true}catch{return false}}
