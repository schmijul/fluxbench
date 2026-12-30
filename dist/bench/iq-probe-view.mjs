import {serializeProject} from '../project/codec.js';
import {makeStockUhdObservation,readStockUhdFrames} from './stock-uhd-observation.mjs';
import {componentLabel} from '../component-names.js';
import {catalog,pinInfo,rfCableModel} from '../data.js';
import {exampleSc16,MAX_BYTES,SAMPLE_RATE} from '../rf-link/uhd-replay.mjs';
import {MAX_PAIRS,MAX_TONES,clipNotice,generateTones,pairsToSc16,pairsToText,parsePairs,samplesToSc16} from '../rf-link/iq-source.mjs';
import {decodeOfdmPacket,encodeOfdmPacket} from '../rf-link/ofdm-packet.mjs';
import {readCapture} from '../studio/stream-files.mjs';
import {createWorkbenchIqSession,encodeWorkbenchProbeSc16,workbenchIqDbfs,workbenchIqSpectrum} from './workbench-iq.mjs';

const setText = (node,value) => {if(node.textContent!==value)node.textContent=value;};
const setAttr = (node,key,value) => {if(node.getAttribute(key)!==value)node.setAttribute(key,value);};
const finite = n => Number.isFinite(n);
const validRate = n => Number.isInteger(n) && n>=2001 && n<=100000000;

const DEMO_TONES=[{frequencyHz:20000,amplitudeDbfs:-11.224,phaseDeg:0},{frequencyHz:220000,amplitudeDbfs:-11.224,phaseDeg:0}];

async function sc16Fingerprint(input) {
  if(!globalThis.crypto?.subtle)throw new Error('Checking the I/Q file requires HTTPS or localhost.');
  const hash=await globalThis.crypto.subtle.digest('SHA-256',input);
  return Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('');
}

export function mountIqProbe({getState,getResult,getPoint,isWorkbench,onScopeOpen,onEditCable}) {
  const ui=id=>document.getElementById(id);
  const controls=ui('iqControls'), source=ui('iqSourceTx'), file=ui('iqSourceFile'), rate=ui('iqSourceRate');
  const useBundled=ui('iqUseBundled'), sourceNote=ui('iqSourceNote');
  const pairsText=ui('iqPairsText'), toneRows=ui('iqToneRows'), toneLength=ui('iqToneLength');
  const message=ui('iqMessage'), packetResult=ui('iqPacketResult');
  const start=ui('iqStart'), pause=ui('iqPause'), stop=ui('iqStop'), status=ui('iqStatus');
  const content=ui('iqProbe'), time=ui('iqTime'), spectrum=ui('iqSpectrum'), size=ui('iqFftSize'), windowType=ui('iqWindow');
  const chart=ui('iqChart'), axis=ui('iqAxis'), panel=ui('measurementPanel');
  const cableModelButton=ui('iqCableModel');
  const exportButton=ui('iqExportSc16'), exportInfo=ui('iqExportInfo'), exportStatus=ui('iqExportStatus');
  const uhdUrl = action => new URL('/__usrp_virtual/'+action, location.href);
  const uhdButton=ui('iqStockUhdRun'), uhdStatus=ui('iqStockUhdStatus');
  let rxPacket;
  let uhdReady=false, uhdBusy=false, liveRun;
  let session, timer, error='', mode='time', bytes=null, fileName='', note='', pending=false, loadVersion=0, sourceSignature, signature, last, lastRead;
  const snapshot = () => session?.snapshot();
  const active = s => ['running','paused'].includes(s?.state);
  const replay = () => getState().rfReplay;
  const needsFile = () => replay()?.source==='external-sc16' && !bytes;
  const savedRate = () => replay()?.sampleRate??SAMPLE_RATE;
  // Typed pairs and tones are regenerated from the project; only files are held as bytes.
  function sourceBytes() {
    const r=replay();
    if(r?.source==='pairs')return pairsToSc16(r.pairs).bytes;
    if(r?.source==='tones')return samplesToSc16(generateTones({tones:r.tones,sampleRate:r.sampleRate,length:r.length})).bytes;
    return bytes??exampleSc16();
  }
  function sourceLabel() {
    const r=replay();
    if(r?.source==='pairs')return `Typed pairs (${r.pairs.length})`;
    if(r?.source==='tones')return `Generated tones (${r.tones.length} × ${r.length} pairs)`;
    return bytes?fileName:r?'Bundled SC16':'Bundled SC16 (no saved source)';
  }
  const fail = e => {invalidate(e?.message||'Cannot use this I/Q source.');note=error;};
  function chooseSource(next,message) {
    const txId=replay()?.txId??source.value;
    if(!txId)throw new Error('Select a virtual transmitter first.');
    ++loadVersion;invalidate();pending=false;
    bytes=null;fileName='';file.value='';
    getState().rfReplay={txId,sampleRate:savedRate(),...next};
    note=message;
  }
  function addToneRow(tone={frequencyHz:1000,amplitudeDbfs:-6,phaseDeg:0}) {
    const row=document.createElement('div'), remove=document.createElement('button');
    for(const [key,label,step] of [['frequencyHz','frequency (Hz)','any'],['amplitudeDbfs','amplitude (dBFS)','any'],['phaseDeg','phase (deg)','any']]) {
      const input=document.createElement('input');
      input.type='number';input.step=step;input.dataset.key=key;input.value=String(tone[key]);
      row.append(input);
    }
    remove.type='button';remove.className='secondary';remove.textContent='Remove';
    remove.addEventListener('click',()=>{row.remove();labelToneRows();});
    row.append(remove);toneRows.append(row);labelToneRows();
  }
  function labelToneRows() {
    [...toneRows.children].forEach((row,k)=>{
      for(const input of row.querySelectorAll('input')) {
        const label={frequencyHz:'frequency (Hz)',amplitudeDbfs:'amplitude (dBFS)',phaseDeg:'phase (deg)'}[input.dataset.key];
        input.setAttribute('aria-label',`Tone ${k+1} ${label}`);
      }
      row.querySelector('button').setAttribute('aria-label',`Remove tone ${k+1}`);
    });
  }
  function setToneRows(tones) {toneRows.replaceChildren();tones.forEach(addToneRow);}
  const readTones = () => [...toneRows.children].map(row=>Object.fromEntries([...row.querySelectorAll('input')]
    .map(i=>[i.dataset.key,i.value.trim()===''?NaN:Number(i.value)])));
  const candidates = () => {
    const {parts,wires}=getState();
    const connected=new Set(wires.filter(w=>w.from[1]==='TX').map(w=>w.from[0]));
    return parts.filter(p=>p.type==='usrp' && connected.has(p.id));
  };
  function updateSources(sources) {
    const state=getState(), options=sources.map(p=>[p.id,componentLabel(p,state.parts,'USRP')]);
    const saved=state.rfReplay?.txId;
    if(saved&&!sources.some(p=>p.id===saved))options.unshift([saved,'Saved transmitter unavailable',true]);
    const next=JSON.stringify([saved,options]);
    if(next===sourceSignature)return;
    const previouslySelected=saved??source.value;
    sourceSignature=next;
    source.replaceChildren(...options.map(([id,label,unavailable])=>{
      const option=new Option(label,id);
      option.disabled=!!unavailable;
      return option;
    }));
    if(options.some(([id])=>id===previouslySelected))source.value=previouslySelected;
  }
  function stopTimer() {clearInterval(timer);timer=undefined;}
  function invalidate(message='') {
    liveRun?.abort();liveRun=undefined;
    rxPacket=undefined;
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
    controls.hidden=!isWorkbench()||(!sources.length&&!replay());
    updateSources(sources);
    if(session&&signature!==graphSignature())invalidate('Circuit changed. Start I/Q again.');
    const s=snapshot(), point=rfPoint();
    const readyTx=sources.some(p=>p.id===source.value);
    start.disabled=pending||needsFile()||!readyTx||active(s);pause.disabled=!active(s)||!!s?.native;stop.disabled=!active(s);
    uhdButton.disabled=!uhdReady||uhdBusy||!readyTx;
    useBundled.hidden=!replay()||replay().source==='bundled';
    setText(sourceNote,note);
    setText(pause,s?.state==='paused'?'Resume':'Pause');
    setText(status,error||(s?.native
      ? (s.state==='ended'
        ? `UHD finished · TX ${s.result.txPairs} pairs · RX ${s.result.rxPairs} pairs`
        : `Running live UHD · ${s.cursor}/2048 pairs`)
      : pending?'Reading I/Q file…':s
        ? `${({running:'Running',paused:'Paused',ended:'End of file',stopped:'Stopped'})[s.state]??s.state} · ${s.cursor}/${s.total} pairs · ${(s.simulationSeconds*1000).toFixed(3)} ms simulated`
        : needsFile()?'SC16 source missing. Reselect the original file under I/Q source.'
          : !readyTx?'Connect or select a virtual transmitter.'
            : `${sourceLabel()} · slowed for inspection`));
    const sampled=isWorkbench()&&!!session&&!!point;
    let result='';
    if(sampled&&s.state==='ended'&&!s.native&&point.wire.to[1]==='RX'&&
      getState().parts.some(part=>part.id===point.wire.to[0]&&part.type==='usrp')) {
      if(rxPacket?.wire!==point.wire) {
        rxPacket={wire:point.wire,packet:session.receivePacket(point)};
      }
      const p=rxPacket.packet;
      if(p) {
        result=p.text===null?'No packet decoded at virtual RX':`Decoded at virtual RX: ${p.text}`;
        result+=p.reason?` · ${p.reason}`:` · RX ${p.rxPowerDbm.toFixed(1)} dBm · Noise ${p.noisePowerDbm.toFixed(1)} dBm · SNR ${p.snrDb.toFixed(1)} dB`;
      }
    }
    setText(packetResult,result);
    packetResult.hidden=!result;
    const opened=sampled&&content.hidden;
    content.hidden=!sampled;
    if(opened)onScopeOpen();
    panel.hidden=sampled||!getPoint();
    exportButton.disabled=true;
    if(!sampled){last=undefined;return;}
    setText(ui('iqLocation'),ui('measurementLabel').textContent);
    const model = rfCableModel(point.wire);
    setText(cableModelButton, model ? 'Edit cable model' : 'Add cable model');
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
    setText(ui('iqProbeNote'), model
      ? `${reading.distanceM.toFixed(2)} m from source · ${reading.lossDb.toFixed(2)} dB cable loss · ${model.lengthM.toFixed(2)} m total`
      : 'Ideal connection · 0 dB loss');
    setText(ui('iqCarrierLabel'),`Relative to ${formatFrequency(reading.carrierHz)} carrier`);
    ui('iqCarrierLabel').hidden=mode!=='spectrum';
    ui('iqPlotContent').hidden=false;
    exportButton.disabled=false;
    setText(exportInfo,`${reading.samples.length} pairs · ${reading.sampleRate.toLocaleString('en-US')} samples/s. Exports the plotted samples, not FFT bins.`);
    renderChart(reading);
  }
  cableModelButton.addEventListener('click', () => onEditCable(getPoint()?.wire));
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
    if(start.disabled)return;
    invalidate();
    try {
      signature=graphSignature();
      const txId=source.value, sampleRate=savedRate();
      session=createWorkbenchIqSession(getState(),getResult(),{txId,bytes:sourceBytes(),sampleRate});
      session.start();tick();
      // The first successful bundled run binds legacy projects to the TX
      // actually used instead of the next render's implicit first option.
      if(!replay())getState().rfReplay={source:'bundled',txId,sampleRate};
      if(snapshot().state==='running')runTimer();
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
  for(const input of [source,rate])input.addEventListener('change',()=>{
    if(uhdBusy)uhdStatus.textContent='Settings changed; run stock UHD again.';
    invalidate();
    const sampleRate=Number(rate.value);
    if(!validRate(sampleRate)) {
      rate.value=String(savedRate());
      error='Sample rate must be an integer from 2,001 to 100,000,000 samples/s.';
      render();
      return;
    }
    if(source.value) {
      getState().rfReplay={source:'bundled',...replay(),txId:source.value,sampleRate};
    }
    render();
  });
  for(const input of [size,windowType])input.addEventListener('change',render);
  useBundled.addEventListener('click',()=>{
    if(useBundled.hidden)return;
    ++loadVersion;invalidate();
    file.value='';rate.value=String(SAMPLE_RATE);bytes=null;fileName='';note='';pending=false;
    getState().rfReplay={source:'bundled',txId:replay().txId,sampleRate:SAMPLE_RATE};
    render();
  });
  file.addEventListener('change',async()=>{
    const selected=Array.from(file.files??[]);
    if(!selected.length)return;
    const version=++loadVersion;
    invalidate();pending=true;note='';
    // Reset the picker so the same file can be selected again after an error.
    file.value='';
    render();
    try {
      let input, data, rateHz=null, clipped=0;
      if(selected.length===1&&/\.(sc16|iq|bin)$/i.test(selected[0].name)) {
        if(!selected[0].size || selected[0].size%4 || selected[0].size>MAX_BYTES)throw new Error('Choose a bounded little-endian SC16 file with complete I/Q pairs.');
        input=await selected[0].arrayBuffer();
        data=new Uint8Array(input);
      } else {
        // CF32, CI16, NumPy, I,Q CSV or SigMF: convert to the SC16 the replay consumes.
        const capture=await readCapture(selected,MAX_PAIRS);
        ({bytes:data,clippedPairs:clipped}=samplesToSc16(capture.samples));
        rateHz=capture.sampleRate;
        input=await selected.find(f=>!f.name.endsWith('.sigmf-meta')).arrayBuffer();
      }
      const sha256=await sc16Fingerprint(input);
      if(version!==loadVersion)return;
      const reattach=needsFile();
      if(reattach&&sha256!==replay().sha256)throw new Error('This I/Q file does not match. Reselect the original file.');
      const txId=replay()?.txId??source.value;
      if(!txId)throw new Error('Select a virtual transmitter before attaching an I/Q file.');
      let rateNote='';
      if(!reattach&&rateHz!==null) {
        if(validRate(rateHz)) {rate.value=String(rateHz);rateNote=` Sample rate ${rateHz.toLocaleString('en-US')} samples/s from the file.`;}
        else rateNote=' The file sample rate is outside 2,001 to 100,000,000 samples/s or not an integer; kept the current rate.';
      }
      getState().rfReplay={source:'external-sc16',txId,sampleRate:reattach?savedRate():Number(rate.value),sha256};
      bytes=data;fileName=selected.map(f=>f.name).join(' + ');
      note=[`Loaded ${data.length/4} pairs.`,clipNotice(clipped),rateNote.trim()].filter(Boolean).join(' ');
    } catch(e) {if(version===loadVersion){error=e.message;note=e.message;}}
    finally {if(version===loadVersion){pending=false;render();}}
  });
  ui('iqMessageApply').addEventListener('click',()=>{
    try {
      const pairs=encodeOfdmPacket(message.value);
      chooseSource({source:'pairs',pairs},`OFDM packet ready · ${pairs.length} I/Q pairs.`);
      pairsText.value=pairsToText(pairs);
    } catch(e) {fail(e);}
    render();
  });
  ui('iqPairsApply').addEventListener('click',()=>{
    try {
      const pairs=parsePairs(pairsText.value), {clippedPairs}=pairsToSc16(pairs);
      chooseSource({source:'pairs',pairs},[`${pairs.length} typed pairs ready.`,clipNotice(clippedPairs)].filter(Boolean).join(' '));
    } catch(e) {fail(e);}
    render();
  });
  ui('iqToneAdd').addEventListener('click',()=>{
    if(toneRows.children.length>=MAX_TONES){note=`At most ${MAX_TONES} tones.`;render();return;}
    addToneRow();
  });
  ui('iqToneDemo').addEventListener('click',()=>{setToneRows(DEMO_TONES);toneLength.value='2048';});
  ui('iqTonesApply').addEventListener('click',()=>{
    try {
      const tones=readTones(), length=Number(toneLength.value), sampleRate=savedRate();
      const {clippedPairs}=samplesToSc16(generateTones({tones,sampleRate,length}));
      chooseSource({source:'tones',length,tones},[`${tones.length} tone${tones.length===1?'':'s'} × ${length} pairs ready.`,clipNotice(clippedPairs)].filter(Boolean).join(' '));
    } catch(e) {fail(e);}
    render();
  });
  uhdButton.addEventListener('click',async()=>{
    if(uhdButton.disabled)return;
    const version=++loadVersion, device=source.value, controller=new AbortController();
    invalidate(); signature=graphSignature();liveRun=controller;
    const run=makeStockUhdObservation();
    session=run;pending=false;uhdBusy=true;uhdButton.disabled=true;
    uhdStatus.textContent='Running the stock examples through this Workbench circuit…';render();
    try {
      // The stock pair supplies its own I/Q, independent of browser replay.
      const {rfReplay,...wiring}=getState();
      const response=await fetch(uhdUrl('run'),{method:'POST',signal:controller.signal,
        headers:{'Content-Type':'application/json'},
        body:JSON.stringify({txId:device,project:serializeProject(wiring)})});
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
      uhdBusy=false;render();
    }
  });
  if(['127.0.0.1','localhost'].includes(location.hostname)) {
    const availability=ui('iqStockUhdAvailability'), retry=ui('iqStockUhdRetry');
    async function checkUhdAvailability() {
      if(retry.getAttribute('aria-disabled')==='true')return;
      retry.setAttribute('aria-disabled','true');
      let reported=false;
      try {
        const response=await fetch(uhdUrl('status'));
        if(!response.headers.get('content-type')?.includes('application/json'))return;
        const result=await response.json();
        if([409,503].includes(response.status)&&result.available===false&&typeof result.error==='string'&&result.error){
          reported=true;
          availability.textContent=`Stock UHD unavailable: ${result.error}`;
          availability.hidden=retry.hidden=false;
          return;
        }
        if(!response.ok||result.available!==true||result.virtualOnly!==true||result.backend!=='stock-uhd-4.8-virtual')return;
        reported=true;
        const moveFocus=document.activeElement===retry;
        availability.textContent='';
        availability.hidden=retry.hidden=true;
        uhdReady=true;
        ui('iqStockUhdCommand').textContent='tx_samples_from_file → FLUXBENCH-VIRTUAL-1\nrx_samples_to_file ← FLUXBENCH-VIRTUAL-1';
        ui('iqStockUhdControls').hidden=false;
        render();
        if(moveFocus&&!uhdButton.disabled)uhdButton.focus();
      } catch {
        // A static Workbench can be served on loopback without the native helper.
      } finally {
        if(!reported&&!retry.hidden)availability.textContent='Could not check the local UHD helper. Try again.';
        retry.removeAttribute('aria-disabled');
      }
    }
    retry.addEventListener('click',checkUhdAvailability);
    checkUhdAvailability();
  }
  function reset() {
    ++loadVersion;file.value='';rate.value=String(savedRate());bytes=null;fileName='';note='';pending=false;uhdStatus.textContent='';
    const r=replay();
    pairsText.value=r?.source==='pairs'?pairsToText(r.pairs):'';
    message.value=(r?.source==='pairs'?decodeOfdmPacket(r.pairs):null)??message.defaultValue;
    setToneRows(r?.source==='tones'?r.tones:DEMO_TONES);toneLength.value=String(r?.source==='tones'?r.length:2048);
    sourceSignature=undefined;
    source.value='';
    invalidate();
  }
  reset();
  return {render,reset,hide(){
    if(snapshot()?.state==='running'){if(snapshot().native)invalidate('Live UHD stopped.');else{session.pause();stopTimer();}}
    render();
  }};
}
