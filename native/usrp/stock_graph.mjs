import {readFileSync,readSync,writeSync} from 'node:fs';
import {solve} from '../../dist/data.js';
import {parseProject} from '../../dist/project/codec.js';
import {parseIqSc16} from '../../dist/fpga/iq.js';
import {createWorkbenchIqStream,encodeWorkbenchProbeSc16} from '../../dist/bench/workbench-iq.mjs';

const sampleRate=Number(process.argv[5]??1_000_000);
const checkOnly=process.argv[4]==='check-project';
const state=parseProject(readFileSync(process.argv[2],'utf8'));
const txId=process.argv[3];
const tx=state.parts.find(p=>p.id===txId&&p.type==='usrp');
if(!tx){
  const message='Select an existing virtual USRP transmitter id.';
  if(!checkOnly)throw new Error(message);
  const wiredTx=state.parts.filter(p=>p.type==='usrp' && state.wires.some(w=>w.from[0]===p.id && w.from[1]==='TX'));
  const id=wiredTx.length===1 && wiredTx[0].id.length<=100 ? wiredTx[0].id : null;
  console.error(`${message} --tx-id takes the project part ID, not its display name.${id ? ` Try --tx-id ${id}` : ''}`);
  process.exit(3);
}
if(Number(tx.props.frequencyHz??915e6)!==915e6)
  throw new Error('This UHD runner requires a 915 MHz virtual TX.');
const graph=createWorkbenchIqStream(state,solve(state),{txId,sampleRate});
const rxWire=state.wires.find(w=>w.to[1]==='RX'&&state.parts.some(p=>p.id===w.to[0]&&p.type==='usrp'&&p.id!==txId));
if(state.parts.filter(p=>p.type==='usrp').length!==2)
  throw new Error('Connect exactly two virtual USRPs for this UHD runner.');
if(checkOnly){
  graph.close();
  process.exit(0);
}

function read(n) {
  const b=Buffer.alloc(n);
  for(let offset=0;offset<n;){
    const len=readSync(0,b,offset,n-offset);
    if(!len){if(!offset)return null;throw Error('Truncated graph input');}
    offset+=len;
  }
  return b;
}
function write(fd,b) {
  for(let offset=0;offset<b.length;)offset+=writeSync(fd,b,offset,b.length-offset);
}
function packed(samples) {
  const wire=Buffer.alloc(16*samples.length);
  for(const [index,[i,q]] of samples.entries()){
    wire.writeDoubleLE(i,16*index);
    wire.writeDoubleLE(q,16*index+8);
  }
  return wire.toString('base64');
}
let cursor=0;
for(let h;(h=read(2));){
  const count=h.readUInt16LE();
  if(!count || count>256 || cursor+count>2048)throw Error('Invalid fixed graph packet');
  graph.push(parseIqSc16(read(count*4)));
  const out=rxWire&&graph.read({kind:'wire',wire:rxWire,fraction:1},count);
  const bytes=out?encodeWorkbenchProbeSc16(out.samples):Buffer.alloc(0);
  const header=Buffer.alloc(2);
  header.writeUInt16LE(bytes.length/4);
  write(1,header);write(1,bytes);
  const wires=[];
  for(const wire of state.wires){
    const p=graph.read({kind:'wire',wire,fraction:0},count);
    if(!p)continue;
    const end=graph.read({kind:'wire',wire,fraction:1},1);
    wires.push({id:wire.id,lengthM:end.distanceM,lossDb:end.lossDb,iq:packed(p.samples)});
  }
  write(2,Buffer.from(JSON.stringify({kind:'frame',first:cursor,end:cursor+count,sampleRate,carrierHz:915e6,wires})+'\n'));
  cursor+=count;
}
if(!cursor || (process.argv[4]!=='local-pair' && cursor!==2048))throw Error('Incomplete I/Q source');
graph.close();
