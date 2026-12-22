// Design-only coordinate offsets in mm, relative to each stock part pivot.
export const movableParts=Object.freeze(['controller','driver','battery','sensor','motor-left','motor-right']);
const keys=['x','y','z','yaw'];
const zero=()=>({x:0,y:0,z:0,yaw:0});
export const emptyLayout=()=>Object.fromEntries(movableParts.map(id=>[id,zero()]));
export const layoutStorageKey='fluxbench.robotics.layout.v1';
const limits={x:200,y:100,z:200,yaw:180};
export function validPose(p){return p&&typeof p==='object'&&keys.every(k=>typeof p[k]==='number'&&Number.isFinite(p[k])&&Math.abs(p[k])<=limits[k]&&Math.abs(p[k]*10-Math.round(p[k]*10))<1e-8)&&Object.keys(p).length===keys.length;}
export function parseLayout(source){const data=typeof source==='string'?JSON.parse(source):source;if(data?.format!=='fluxbench-assembly-layout-v1'||!data.parts||Object.keys(data.parts).length!==movableParts.length||!movableParts.every(id=>Object.hasOwn(data.parts,id)&&validPose(data.parts[id])))throw Error('Invalid assembly layout.');return Object.fromEntries(movableParts.map(id=>[id,Object.fromEntries(keys.map(k=>[k,data.parts[id][k]]))]));}
export const encodeLayout=parts=>JSON.stringify({format:'fluxbench-assembly-layout-v1',parts});
export function clampPose(p,snap=false){return Object.fromEntries(keys.map(k=>{let v=Number(p[k]);if(!Number.isFinite(v))throw Error('Invalid position.');const step=snap?(k==='yaw'?15:5):.1;v=Math.round(v/step)*step;return [k,Math.max(-limits[k],Math.min(limits[k],Math.round(v*10)/10))];}));}
export function loadSavedLayout(storage){try{return parseLayout(storage.getItem(layoutStorageKey))}catch{return emptyLayout()}}
export function storeLayout(storage,parts){try{storage.setItem(layoutStorageKey,encodeLayout(parts));return true}catch{return false}}
