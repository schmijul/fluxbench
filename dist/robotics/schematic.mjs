import {catalog} from './component-project.mjs';
import {terminals,endpointKey,edgeKey,connectedNets,validateWires} from './connectivity.mjs';

// A block-level topology diagram, not a standardized circuit or a net solver.
// A single deterministic layout puts all terminal anchors toward a routing aisle.
export function schematicGeometry(parts,wires){
  const checked=validateWires(parts,wires),cards=[],anchors=new Map(),bottom=[54,69];
  const ordered=[...parts].sort((a,b)=>Number(a.id.slice(1))-Number(b.id.slice(1)));
  for(const p of ordered){
    const side=['chassis','battery','controller'].includes(p.type)?0:1;
    const x=side?600:32,y=bottom[side],ports=terminals[p.type];
    const height=50+Math.max(1,ports.length)*30;
    const card={id:p.id,type:p.type,name:catalog[p.type],x,y,width:254,height,side,ports:[]};
    ports.forEach((t,index)=>{const a={key:endpointKey({part:p.id,port:t.id}),part:p.id,port:t.id,kind:t.kind,x:side?x:x+card.width,y:y+52+index*30};card.ports.push(a);anchors.set(a.key,a)});
    cards.push(card);bottom[side]+=Math.ceil((height+22)/30)*30;
  }
  const nets=connectedNets(parts,checked);
  const endpointNets=new Map(nets.flatMap(n=>n.endpoints.map(e=>[endpointKey(e),n.id])));
  const incidents=new Map();
  for(const w of checked)for(const e of [w.from,w.to]){
    const key=endpointKey(e);
    if(!incidents.has(key))incidents.set(key,[]);
    incidents.get(key).push(edgeKey(w));
  }
  for(const edges of incidents.values())edges.sort();
  const offset=(a,key)=>{
    const edges=incidents.get(a.key),n=edges.length;
    return n===1?0:(edges.indexOf(key)/(n-1)-.5)*12;
  };
  const links=checked.map((w,index)=>{
    const key=edgeKey(w),a=anchors.get(endpointKey(w.from)),b=anchors.get(endpointKey(w.to));
    const lane=310+(index+1)*266/(checked.length+1);
    const ay=a.y+offset(a,key),by=b.y+offset(b,key);
    const ax=a.x+(a.x===286?12:-12),bx=b.x+(b.x===286?12:-12);
    return {index,key,netId:endpointNets.get(a.key),kind:a.kind,a,b,
      d:`M ${a.x} ${a.y} L ${ax} ${ay} H ${lane} V ${by} H ${bx} L ${b.x} ${b.y}`};
  });
  return {cards,links,nets,width:886,height:Math.max(340,...bottom)+20};
}
const NS='http://www.w3.org/2000/svg';
function el(tag,attrs={},content){const node=document.createElementNS(NS,tag);for(const [k,v] of Object.entries(attrs))node.setAttribute(k,String(v));if(content!==undefined)node.textContent=content;return node}
function interactive(node,label,action){node.setAttribute('role','button');node.setAttribute('tabindex','0');node.setAttribute('aria-label',label);node.addEventListener('click',action);node.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();action()}});return node}
export function renderSchematic(svg,parts,wires,{selected='robot',pending=null,selectedWire=null,onPart=()=>{},onPort=()=>{},onWire=()=>{}}={}){
  const {cards,links,nets,width,height}=schematicGeometry(parts,wires);svg.setAttribute('viewBox',`0 0 ${width} ${height}`);svg.style.aspectRatio=`${width}/${height}`;
  const used=new Map(nets.flatMap(n=>n.endpoints.map(e=>[endpointKey(e),n.id.toUpperCase()])));
  const degree=new Map();for(const l of links)for(const a of [l.a,l.b])degree.set(a.key,(degree.get(a.key)||0)+1);
  const nodes=[el('text',{x:32,y:30,class:'schematic-heading'},'COMPONENT TOPOLOGY'),el('text',{x:854,y:30,'text-anchor':'end',class:'schematic-meta'},`${parts.length} components · ${links.length} wires · ${nets.length} nets`)];
  if(!cards.length)nodes.push(el('text',{x:443,y:155,'text-anchor':'middle',class:'schematic-heading'},'Empty design — add a component from the catalog.'));
  for(const l of links){const g=interactive(el('g',{'data-link':l.index,'data-edge':l.key,'data-net':l.netId,class:`schematic-link kind-${l.kind}${selectedWire===l.key?' selected':''}`}),`Select wire W${l.index+1}, ${l.netId.toUpperCase()}, ${l.a.key} to ${l.b.key}`,()=>onWire(l.key));g.append(el('path',{d:l.d,class:'schematic-hit'}),el('path',{d:l.d,class:'schematic-wire'}));g.append(el('title',{},`W${l.index+1} · ${l.netId.toUpperCase()} · ${l.a.key} → ${l.b.key} (${l.kind})`));nodes.push(g)}
  for(const c of cards){const g=el('g',{'data-card':c.id,class:`schematic-card${selected===c.id?' selected':''}`});const head=interactive(el('g',{'data-part':c.id}),`Inspect ${c.name} ${c.id}`,()=>onPart(c.id));g.append(el('rect',{x:c.x,y:c.y,width:c.width,height:c.height,rx:7,class:'schematic-box'}));head.append(el('rect',{x:c.x,y:c.y,width:c.width,height:38,rx:7,class:'schematic-header-hit'}),el('path',{d:`M ${c.x} ${c.y+38} H ${c.x+c.width}`,class:'schematic-rule'}),el('text',{x:c.x+12,y:c.y+24,class:'schematic-name'},c.name),el('text',{x:c.x+c.width-12,y:c.y+24,'text-anchor':'end',class:'schematic-id'},`#${c.id.slice(1)}`));g.append(head);
    if(!c.ports.length)g.append(el('text',{x:c.x+12,y:c.y+60,class:'schematic-meta'},'Mechanical · no electrical terminals'));
    for(const a of c.ports){const isUsed=used.has(a.key);const p=interactive(el('g',{'data-port':a.key,'data-net':used.get(a.key)||'',class:`schematic-port kind-${a.kind}${isUsed?' connected':''}${pending===a.key?' pending':''}`}),`${c.name} ${a.port} ${a.kind}${isUsed?' '+used.get(a.key)+' with '+degree.get(a.key)+' wire(s)':' open'}`,()=>onPort(a.key));p.append(el('rect',{x:c.x+6,y:a.y-12,width:c.width-12,height:24,rx:4,class:'schematic-port-hit'}),el('circle',{cx:a.x,cy:a.y,r:5}),el('text',{x:c.side?c.x+14:c.x+c.width-14,y:a.y+4,'text-anchor':c.side?'start':'end',class:'schematic-port-name'},a.port),el('text',{x:c.side?c.x+c.width-15:c.x+15,y:a.y+4,'text-anchor':c.side?'end':'start',class:'schematic-port-kind'},a.kind+(isUsed?' · '+used.get(a.key):'')));g.append(p)}
    nodes.push(g);
  }
  const focused=document.activeElement,focusKey=svg.contains(focused)?['data-port','data-part','data-edge'].map(k=>[k,focused.getAttribute(k)]).find(([,v])=>v!==null):null;
  svg.replaceChildren(...nodes);
  if(focusKey){const [attr,value]=focusKey;[...svg.querySelectorAll(`[${attr}]`)].find(n=>n.getAttribute(attr)===value)?.focus({preventScroll:true})}
}
