const labels=Object.freeze({
  interrupt:'D2 interrupt → D13',
  'wrong-pin':'D2 interrupt → D12',
  'compile-error':'Compiler error example',
});
const pins=new Set(['D12','D13']);
export const unoCases=Object.entries(labels);
const isLocal = () => location.protocol==='http:'&&['127.0.0.1','localhost'].includes(location.hostname);
export async function discoverUnoFirmware(){
  if(!isLocal())return null;
  try{
    const r=await fetch('/__uno_firmware/examples',{cache:'no-store',credentials:'same-origin',redirect:'error',signal:AbortSignal.timeout(1500)});
    if(!r.ok)return null;
    const cases=await r.json();
    return unoCases.every(([k])=>typeof cases?.[k]==='string'&&cases[k].length<2000)?cases:null;
  }catch{return null;}
}
export async function runUnoFirmware(name) {
  if(!isLocal())throw Error('Uno firmware needs the local Workbench runner.');
  if(!Object.hasOwn(labels,name))throw Error('Unknown fixed example.');
  const r=await fetch('/__uno_firmware/run/'+name,{method:'POST',credentials:'same-origin',redirect:'error',signal:AbortSignal.timeout(150000)});
  if(!r.ok) {
    const problem=await r.json().catch(()=>null);
    throw Error(typeof problem?.error==='string' ? problem.error : 'Uno compile failed.');
  }
  const data=await r.json();
  if(data.fixture!==name||typeof data.source!=='string'||data.source.length>=2000||data.target!=='arduino:avr:uno')throw Error('Unexpected Uno firmware result.');
  if(data.outcome==='COMPILE_FAILED'&&typeof data.diagnostic==='string')return data;
  if(data.trace?.clockHz!==16e6||!Number.isInteger(data.trace?.cycles)||data.trace.cycles<1||
      !Array.isArray(data.trace?.outputs)||!Array.isArray(data.trace?.pinEvents)||
      !Array.isArray(data.trace?.inputs))throw Error('Invalid Uno trace.');
  return data;
}

export function tracePin(point, id) {
  if(point?.kind==='pin')return point.id===id&&pins.has(point.pin)?point.pin:null;
  if(point?.kind==='wire') {
    for(const [part, pin] of [point.wire.from,point.wire.to])if(part===id&&pins.has(pin))return pin;
  }
  return null;
}
export function tracePlot(data,pin) {
  const {trace}=data, mode=trace.pinEvents.find(e=>e.pin===pin&&['Low','High'].includes(e.mode));
  if(!mode)return {message:'Undriven · 0 transitions',path:'',duration:trace.cycles/trace.clockHz*1000};
  const edges=trace.outputs.filter(e=>e.pin===pin), pos=cycle=>Math.max(0,Math.min(300,300*cycle/trace.cycles)).toFixed(2);
  let plot='M'+pos(mode.cycle)+' '+(mode.mode==='High'?12:42);
  for(const e of edges)plot+=' H'+pos(e.cycle)+' V'+(e.level?12:42);
  return {message:edges.length+' transitions',path:plot+' H300',duration:trace.cycles/trace.clockHz*1000};
}

/**
 * Mount the optional local firmware controls inside the existing Code Editor.
 * Call refresh() on editor selection/view changes. Call invalidate() before
 * replacing the project or topology. getRevision() must return a stable
 * token (e.g. project+wiring signature) to reject stale in-flight traces.
 */
export function mountUnoFirmware({container, getTarget, getRevision, onCapture, onProbe = () => {}, onAvailability = () => {}, beforeRun = () => {}}) {
  const panel = document.createElement('details');
  const summary = document.createElement('summary');
  summary.textContent='Run compiled Uno firmware';
  panel.className='uno-firmware-controls';
  panel.hidden=true;
  const targetText=document.createElement('p');
  const choice = document.createElement('select');
  choice.setAttribute('aria-label','Bundled Uno firmware example');
  choice.replaceChildren(...unoCases.map(([id,label])=>new Option(label,id)));
  const source = document.createElement('textarea');
  source.readOnly=true;
  source.rows=8;
  source.setAttribute('aria-label','Bundled Arduino C++ source');
  source.spellcheck=false;
  const run=document.createElement('button');
  run.type='button';
  run.textContent='Run firmware';
  const inspect=document.createElement('button');
  inspect.type='button';
  inspect.textContent='Inspect captured GPIO';
  inspect.hidden=true;
  const status=document.createElement('output');
  status.setAttribute('role','status');
  panel.append(summary,targetText,choice,source,run,inspect,status);
  container.append(panel);

  let examples, generation=0, busy=false, deviceId=null, capture;
  const initial='Fixed D2 inputs · real compiled AVR C++ · local, no hardware';
  function refresh() {
    const target=getTarget();
    const nextId=target?.type==='arduino' ? target.id : null;
    if(nextId!==deviceId){invalidate();deviceId=nextId;}
    targetText.textContent=nextId ? `${target.label ?? target.name ?? 'Arduino Uno'} · local Arduino CLI → virtual AVR` : '';
    panel.hidden=!examples||!nextId;
    run.disabled=busy;
    choice.disabled=busy;
    inspect.hidden=!capture;
    if(examples && source.value!==examples[choice.value])source.value=examples[choice.value];
  }
  function invalidate() {
    generation++;
    const hadCapture=Boolean(capture);
    capture=undefined;
    inspect.hidden=true;
    status.textContent=initial;
    if(hadCapture)onCapture(null);
  }
  choice.addEventListener('change',()=>{invalidate();refresh();});
  inspect.addEventListener('click',()=>{if(capture) onProbe(capture);});
  run.addEventListener('click', async()=>{
    const target=getTarget();
    if(busy||!examples||target?.type!=='arduino')return;
    beforeRun();
    invalidate();
    const token=generation, revision=getRevision(), name=choice.value;
    busy=true;
    status.textContent='Compiling and running on the virtual Uno…';
    refresh();
    try {
      const result=await runUnoFirmware(name);
      if(token!==generation||target.id!==getTarget()?.id||revision!==getRevision())return;
      if(result.source!==examples[name])throw Error('Bundled source changed; reload the Workbench.');
      if(result.outcome==='COMPILE_FAILED') {
        status.textContent=result.diagnostic || 'Compiler rejected this sketch.';
      } else {
        capture={id:target.id,data:result};
        const d13=tracePlot(result,'D13'),d12=tracePlot(result,'D12');
        status.textContent=`GPIO captured · D13: ${d13.message} · D12: ${d12.message}`;
        onCapture(capture);
      }
    } catch(error) {
      if(token===generation&&revision===getRevision())status.textContent=error.message;
    } finally {busy=false;refresh();}
  });
  status.textContent=initial;
  discoverUnoFirmware().then(value=>{examples=value;onAvailability(Boolean(value));refresh();});
  return {refresh,invalidate,element:panel};
}

/** Attach a captured-AVR trace to a real existing Workbench probe point. */
export function mountUnoCaptureProbe(container) {
  const box=document.createElement('section');
  box.setAttribute('aria-label','Captured Uno firmware GPIO');
  box.hidden=true;
  const label=document.createElement('strong');
  const description=document.createElement('output');
  const ns='http://www.w3.org/2000/svg';
  const svg=document.createElementNS(ns,'svg'), path=document.createElementNS(ns,'path');
  svg.setAttribute('viewBox','0 0 300 54');
  svg.setAttribute('width','270');
  svg.setAttribute('role','img');
  svg.setAttribute('aria-label','Captured virtual AVR digital trace');
  path.setAttribute('stroke','currentColor');
  path.setAttribute('fill','none');
  path.setAttribute('stroke-width','2');
  svg.append(path);
  box.append(label,description,svg);
  container.append(box);
  return {
    render(point,capture) {
      const pin=capture&&tracePin(point,capture.id);
      box.hidden=!pin;
      if(!pin)return false;
      const plot=tracePlot(capture.data,pin);
      label.textContent=`Virtual Uno ${pin} · captured GPIO`;
      description.textContent=`${plot.message} · ${plot.duration.toFixed(3)} ms capture`;
      svg.toggleAttribute('hidden',!plot.path);
      path.setAttribute('d',plot.path);
      return true;
    },
  };
}
