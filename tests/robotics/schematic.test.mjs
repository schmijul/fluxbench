import {test} from 'node:test';
import assert from 'node:assert/strict';
import {schematicGeometry} from '../../dist/robotics/schematic.mjs';
const part=(id,type,x=0)=>({id,type,pose:{x,y:0,z:0,yaw:0}});
test('schematic shares actual typed endpoints independent of model pose',()=>{
 const parts=[part('p1','battery'),part('p2','driver'),part('p3','sensor')];
 const wires=[{from:{part:'p1',port:'+'},to:{part:'p2',port:'VIN'}}];
 const a=schematicGeometry(parts,wires); const b=schematicGeometry(parts.map(p=>({...p,pose:{...p.pose,x:50,yaw:60}})),wires);
 assert.deepEqual(a,b);assert.equal(a.links[0].a.key,'p1/+');assert.equal(a.links[0].b.key,'p2/VIN');assert.equal(a.links[0].kind,'supply');assert.equal(a.cards.length,3);assert.equal(a.links[0].a.x,286);assert.equal(a.links[0].b.x,600);
 assert.throws(()=>schematicGeometry(parts,[{...wires[0],to:{part:'p2',port:'GND'}}]),/same type/);
});
test('all repeated components get distinct non-overlapping cards and terminal anchors',()=>{
 const parts=Array.from({length:32},(_,i)=>part('p'+(i+1),'driver'));
 const {cards,height}=schematicGeometry(parts,[]);assert.equal(cards.length,32);assert.equal(new Set(cards.flatMap(c=>c.ports.map(p=>p.key))).size,32*10);
 assert(cards.every((c,i)=>!i||c.y>cards[i-1].y+cards[i-1].height));assert(height>cards.at(-1).y+cards.at(-1).height);
});
test('opposite-column independent endpoint rows never overlap',()=>{
 const parts=[part('p1','battery'),part('p2','driver'),part('p3','battery'),part('p4','driver')];
 const wires=[{from:{part:'p2',port:'VIN'},to:{part:'p4',port:'VIN'}},{from:{part:'p1',port:'+'},to:{part:'p3',port:'+'}}];
 const {cards,links}=schematicGeometry(parts,wires); const rows=cards.flatMap(c=>c.ports.map(p=>p.y));
 assert.equal(new Set(rows).size,rows.length);
 assert(rows.every((y,i)=>rows.every((other,j)=>i===j||Math.abs(y-other)>=15)));
 assert.notEqual(links[0].a.y,links[1].a.y);
});

test('branch segments have distinct routes, stable edge IDs and the same connected net label',()=>{
  const parts=[part('p1','battery'),part('p2','driver'),part('p3','controller')];
  const wires=[{from:{part:'p1',port:'+'},to:{part:'p2',port:'VIN'}},{from:{part:'p1',port:'+'},to:{part:'p3',port:'POWER'}}];
  const {links,nets}=schematicGeometry(parts,wires);
  assert.equal(nets.length,1);
  assert.equal(links[0].netId,links[1].netId);
  assert.notEqual(links[0].key,links[1].key);
  assert.deepEqual(links[0].a,links[1].a);
  assert.notEqual(links[0].d,links[1].d);
  assert.equal(schematicGeometry(parts,wires.slice(1)).links[0].key,links[1].key);
});
