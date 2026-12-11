import {serializeProject} from '../project/codec.js';
import {makeStockUhdObservation,readStockUhdFrames} from './stock-uhd-observation.mjs';
import {componentLabel} from '../component-names.js';
import {catalog,pinInfo} from '../data.js';
import {exampleSc16,MAX_BYTES,SAMPLE_RATE} from '../rf-link/uhd-replay.mjs';
import {createWorkbenchIqSession,encodeWorkbenchProbeSc16,workbenchIqDbfs,workbenchIqSpectrum} from './workbench-iq.mjs';

const setText = (node,value) => {if(node.textContent!==value)node.textContent=value;};
const setAttr = (node,key,value) => {if(node.getAttribute(key)!==value)node.setAttribute(key,value);};
const finite = n => Number.isFinite(n);

export function mountIqProbe({getState,getResult,getPoint,isWorkbench,onScopeOpen}) {
  const ui=id=>document.getElementById(id);
  const controls=ui('iqControls'), source=ui('iqSourceTx'), file=ui('iqSourceFile'), rate=ui('iqSourceRate');
  const start=ui('iqStart'), pause=ui('iqPause'), stop=ui('iqStop'), status=ui('iqStatus');
  const content=ui('iqProbe'), time=ui('iqTime'), spectrum=ui('iqSpectrum'), size=ui('iqFftSize'), windowType=ui('iqWindow');
  const chart=ui('iqChart'), axis=ui('iqAxis'), panel=ui('measurementPanel');
  const exportButton=ui('iqExportSc16'), exportInfo=ui('iqExportInfo'), exportStatus=ui('iqExportStatus');
  const uhdUrl = action => new URL('/__usrp_virtual/'+action, location.href);
  const uhdButton=ui('iqStockUhdRun'), uhdStatus=ui('iqStockUhdStatus');
  let uhdReady=false, uhdBusy=false, liveRun;
  let session, timer, error='', mode='time', bytes=null, fileName='', pending=false, loadVersion=0, sourceSignature, signature, last, lastRead;
  const snapshot = () => session?.snapshot();
  const active = s => ['running','paused'].includes(s?.state);
  const candidates = () => {
    const {parts,wires}=getState();
    const connected=new Set(wires.filter(w=>w.from[1]==='TX').map(w=>w.from[0]));
    return parts.filter(p=>p.type==='usrp' && connected.has(p.id));
  };
  function updateSources(sources) {
    const state=getState(), options=sources.map(p=>[p.id,componentLabel(p,state.parts,'USRP')]);
    const next=JSON.stringify(options);
    if(next===sourceSignature)return;
    const previouslySelected=source.value;
    sourceSignature=next;
    source.replaceChildren(...options.map(([id,label])=>new Option(label,id)));
    if(sources.some(p=>p.id===previouslySelected))source.value=previouslySelected;
  }
  function stopTimer() {clearInterval(timer);timer=undefined;}
  function invalidate(message='') {
    liveRun?.abort();liveRun=undefined;
    stopTimer();session=signature=last=lastRead=undefined;error=message;
    setText(exportStatus,'');
  }
  // Coordinates and names are presentation; only electrical edits invalidate samples.
  function graphSignature() {
    const {parts,wires}=getState();
    return JSON.stringify([parts.map(({id,type,props})=>[id,type,props]),
      wires.map(({id,from,to,lengthM,lossPerM})=>[id,from,to,lengthM,lossPerM])]);
  }
  function rfPoint() {
    const p=getPoint(), state=getState();
    if(p?.kind!=='wire'||!state.wires.includes(p.wire))return null;
    const src=state.parts.find(x=>x.id===p.wire.from[0]);
    return src && pinInfo(src.type,p.wire.from[1]).domain==='rf' ? p:null;
  }
  function tick() {
    if(!session)return;
    const next=session.advance(64);
    if(next.state!=='running')stopTimer();
    render();
  }
  function runTimer() {stopTimer();timer=setInterval(tick,120);}
  function formatLevel(value) {return finite(value)?`${value.toFixed(2)} dBFS`:'−∞ dBFS';}
  function formatFrequency(value) {
    if(Math.abs(value)>=1e6)return `${+(value/1e6).toFixed(3)} MHz`;
    if(Math.abs(value)>=1000)return `${+(value/1e3).toFixed(2)} kHz`;
    return `${+value.toFixed(1)} Hz`;
  }
  // Downsample only for drawing, selecting bin minima and maxima so peaks at
  // larger FFT sizes are not erased. The DSP always receives the full window.
  function points(values) {
    const n=values.length,stride=Math.max(1,Math.ceil(n/300)),out=[];
    for(let i=0;i<n;i+=stride){
      let lo=i,hi=i;
      for(let j=i+1;j<Math.min(n,i+stride);j++){
        if(values[j]<values[lo])lo=j;if(values[j]>values[hi])hi=j;
      }
      out.push(...(lo===hi?[lo]:lo<hi?[lo,hi]:[hi,lo]));
    }
    return out.map(i=>[n>1?i/(n-1):.5,values[i]]);
  }
  function draw(node,values,lo,hi) {
    const path=points(values).map(([x,y],i)=>`${i?'L':'M'}${(x*300).toFixed(2)},${(86-82*(Math.min(hi,Math.max(lo,finite(y)?y:lo))-lo)/(hi-lo)).toFixed(2)}`).join(' ');
    setAttr(node,'d',path);
  }
  function renderChart(reading) {
    const key=[reading.wireId,reading.distanceM,reading.firstSample,reading.endExclusive,mode,size.value,windowType.value].join('|');
    if(last===key)return;
    last=key;
    chart.dataset.firstSample=String(reading.firstSample);
    chart.dataset.endExclusive=String(reading.endExclusive);
    chart.dataset.mode=mode;
    setText(ui('iqSampleRange'),`Samples ${reading.firstSample}–${reading.endExclusive-1}`);
    setText(ui('iqReference'),formatLevel(workbenchIqDbfs(reading.samples)));
    if(mode==='time') {
      const i=reading.samples.map(s=>s[0]),q=reading.samples.map(s=>s[1]);
      // A fixed minimum full-scale reference makes attenuation visibly
      // comparable when moving a probe (over-range expands, never clips).
      const fullScale=Math.max(1,...i.map(Math.abs),...q.map(Math.abs));
      draw(ui('iqTraceA'),i,-fullScale,fullScale);draw(ui('iqTraceB'),q,-fullScale,fullScale);
      ui('iqTraceB').removeAttribute('hidden');
      const duration=1e6*(reading.endExclusive-reading.firstSample-1)/reading.sampleRate;
      setText(ui('iqAxisStart'),'0 µs');setText(ui('iqAxisEnd'),`${+duration.toFixed(3)} µs`);
      setText(ui('iqScale'),`I / Q · ±${+fullScale.toFixed(3)} FS`);
      setAttr(chart,'aria-label','In-phase and quadrature time plot');
    } else {
      const result=workbenchIqSpectrum(reading.samples,reading.sampleRate,{fftSize:Number(size.value),window:windowType.value});
      const upper=Math.max(0,...Array.from(result.powerDbfs).filter(finite)),lower=Math.min(-100,upper-80);
      draw(ui('iqTraceA'),result.powerDbfs,lower,upper);
      ui('iqTraceB').setAttribute('hidden','');
      setText(ui('iqAxisStart'),formatFrequency(result.frequencyHz[0]));
      setText(ui('iqAxisEnd'),formatFrequency(result.frequencyHz.at(-1)));
      setText(ui('iqScale'),`${result.fftSize}-point FFT · ${lower} to ${+upper.toFixed(1)} dBFS`);
      setAttr(chart,'aria-label','I/Q frequency spectrum relative to carrier');
    }
    axis.hidden=false;
  }
  function render() {
    const sources=candidates();
    controls.hidden=!isWorkbench()||!sources.length;
    updateSources(sources);
    if(session&&signature!==graphSignature())invalidate('Circuit changed. Start I/Q again.');
    const s=snapshot(), point=rfPoint();
    start.disabled=pending||active(s);pause.disabled=!active(s)||!!s?.native;stop.disabled=!active(s);
    setText(pause,s?.state==='paused'?'Resume':'Pause');
    setText(status,error||(s?.native
      ? (s.state==='ended'
        ? `UHD finished · TX ${s.result.txPairs} pairs · RX ${s.result.rxPairs} pairs`
        : `Running live UHD · ${s.cursor}/2048 pairs`)
      : pending?'Reading I/Q file…':s
        ? `${({running:'Running',paused:'Paused',ended:'End of file',stopped:'Stopped'})[s.state]??s.state} · ${s.cursor}/${s.total} pairs · ${(s.simulationSeconds*1000).toFixed(3)} ms simulated`
        : `${bytes?fileName:'Bundled SC16'} · slowed for inspection`));
    const sampled=isWorkbench()&&!!session&&!!point;
    const opened=sampled&&content.hidden;
    content.hidden=!sampled;
    if(opened)onScopeOpen();
    panel.hidden=sampled||!getPoint();
    exportButton.disabled=true;
    if(!sampled){last=undefined;return;}
    setText(ui('iqLocation'),ui('measurementLabel').textContent);
    const windowSize=Number(size.value);
    if(!lastRead || lastRead.cursor!==s.cursor || lastRead.wire!==point.wire
      || lastRead.fraction!==point.fraction || lastRead.size!==windowSize) {
      lastRead={cursor:s.cursor,wire:point.wire,fraction:point.fraction,size:windowSize,
        reading:session.read(point,windowSize)};
    }
    const {reading}=lastRead;
    if(!reading) {
      setText(ui('iqProbeNote'),s.cursor?'No sampled I/Q reaches this cable.':'Waiting for samples…');
      ui('iqPlotContent').hidden=true;
      last=undefined;
      return;
    }
    setText(ui('iqProbeNote'),`${reading.distanceM.toFixed(2)} m from source · ${reading.lossDb.toFixed(2)} dB cable loss`);
    setText(ui('iqCarrierLabel'),`Relative to ${formatFrequency(reading.carrierHz)} carrier`);
    ui('iqCarrierLabel').hidden=mode!=='spectrum';
    ui('iqPlotContent').hidden=false;
    exportButton.disabled=false;
    setText(exportInfo,`${reading.samples.length} pairs · ${reading.sampleRate.toLocaleString('en-US')} samples/s. Exports the plotted samples, not FFT bins.`);
    renderChart(reading);
  }
  exportButton.addEventListener('click',()=>{
    render();
    if(exportButton.disabled)return;
    const {reading}=lastRead;
    setText(exportStatus,'');
    try {
      const raw=encodeWorkbenchProbeSc16(reading.samples);
      const url=URL.createObjectURL(new Blob([raw],{type:'application/octet-stream'}));
      const link=document.createElement('a');
      link.href=url;
      link.download=`fluxbench-iq-${reading.sampleRate}sps-${reading.firstSample}-${reading.endExclusive-1}.sc16`;
      document.body.append(link);
      try {link.click();} finally {link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);}
    } catch(e) {setText(exportStatus,e.message);}
  });
  start.addEventListener('click',()=>{
    invalidate();
    try {
      signature=graphSignature();
      session=createWorkbenchIqSession(getState(),getResult(),{txId:source.value,bytes:bytes??exampleSc16(),sampleRate:Number(rate.value)});
      session.start();tick();runTimer();
    } catch (e) {invalidate(e?.message||'Cannot start sampled I/Q.');}
    render();
  });
  pause.addEventListener('click',()=>{
    if(!session)return;
    if(snapshot().state==='paused'){session.start();runTimer();}
    else {session.pause();stopTimer();}
    render();
  });
  stop.addEventListener('click',()=>{if(snapshot()?.native)invalidate('Live UHD stopped.');else session?.stop();stopTimer();render();});
  ui('iqProbeClose').addEventListener('click',()=>ui('measurementClear').click());
  for(const [button,kind] of [[time,'time'],[spectrum,'spectrum']])button.addEventListener('click',()=>{
    mode=kind;setAttr(time,'aria-pressed',String(kind==='time'));setAttr(spectrum,'aria-pressed',String(kind==='spectrum'));render();
  });
  for(const input of [source,rate])input.addEventListener('change',()=>{if(uhdBusy){++loadVersion;pending=false;uhdStatus.textContent='Settings changed; run stock UHD again.';}invalidate();render();});
  for(const input of [size,windowType])input.addEventListener('change',render);
  file.addEventListener('change',async()=>{
    const version=++loadVersion, selected=file.files?.[0];
    invalidate();bytes=null;fileName='';pending=!!selected;
    render();
    if(!selected)return;
    try {
      if(!selected.size || selected.size%4 || selected.size>MAX_BYTES)throw new Error('Choose a bounded little-endian SC16 file with complete I/Q pairs.');
      const input=await selected.arrayBuffer();
      if(version!==loadVersion)return;
      bytes=new Uint8Array(input);fileName=selected.name;
    } catch(e) {if(version===loadVersion){error=e.message;file.value='';}}
    finally {if(version===loadVersion){pending=false;render();}}
  });
  uhdButton.addEventListener('click',async()=>{
    if(!uhdReady||uhdBusy)return;
    const version=++loadVersion, device=source.value, controller=new AbortController();
    invalidate(); signature=graphSignature();liveRun=controller;
    const run=makeStockUhdObservation();
    session=run;pending=false;uhdBusy=true;uhdButton.disabled=true;
    uhdStatus.textContent='Running the stock examples through this Workbench circuit…';render();
    try {
      const response=await fetch(uhdUrl('run'),{method:'POST',signal:controller.signal,
        headers:{'Content-Type':'application/json'},
        body:JSON.stringify({txId:device,project:serializeProject(getState())})});
      await readStockUhdFrames(response,frame=>{
        if(controller.signal.aborted||version!==loadVersion||session!==run)return;
        run.accept(frame);render();
      });
      if(controller.signal.aborted||version!==loadVersion||session!==run)return;
      if(run.snapshot().state!=='ended')throw new Error('The receiver did not complete.');
      uhdStatus.textContent=`Independent stock RX: ${run.snapshot().result.rxPairs} I/Q pairs.`;
    } catch(e) {
      if(!controller.signal.aborted&&version===loadVersion&&session===run){
        invalidate();uhdStatus.textContent=e.message;
      }
    } finally {
      if(liveRun===controller)liveRun=undefined;
      uhdBusy=false;uhdButton.disabled=false;render();
    }
  });
  if(['127.0.0.1','localhost'].includes(location.hostname)) {
    fetch(uhdUrl('status')).then(async response=>{
      if(!response.ok||!response.headers.get('content-type')?.includes('application/json'))return;
      const result=await response.json();
      if(result.available!==true||result.virtualOnly!==true||result.backend!=='stock-uhd-4.8-virtual')return;
      uhdReady=true;
      ui('iqStockUhdCommand').textContent='tx_samples_from_file → FLUXBENCH-VIRTUAL-1\nrx_samples_to_file ← FLUXBENCH-VIRTUAL-1';
      ui('iqStockUhdControls').hidden=false;
    }).catch(()=>{});
  }
  return {render,reset(){
    ++loadVersion;file.value='';rate.value=String(SAMPLE_RATE);bytes=null;fileName='';pending=false;uhdStatus.textContent='';
    invalidate();
  },hide(){
    if(snapshot()?.state==='running'){if(snapshot().native)invalidate('Live UHD stopped.');else{session.pause();stopTimer();}}
    render();
  }};
}
