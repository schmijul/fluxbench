import {runScenario,stepUs} from './model.mjs';
import {drawScene} from './view.mjs';
import {mountSuite} from '../suite/shell.mjs';
import {createWebGLView} from './webgl-view.mjs';
import {partNames,inspectPart} from './part-inspector.mjs';
import {movableParts,emptyLayout,loadSavedLayout,storeLayout,parseLayout,encodeLayout,clampPose} from './assembly-layout.mjs';
const $ = id => document.getElementById(id);
let run, isReplay = false, playing = false, started, animation = 0, adc = [];
let spatialView,selectedPart='robot',design=false,layout=emptyLayout();
try{layout=loadSavedLayout(window.localStorage)}catch{}
const poseInputs={x:'layoutX',y:'layoutY',z:'layoutZ',yaw:'layoutYaw'};
function updatePoseForm(){const movable=movableParts.includes(selectedPart);for(const [key,id] of Object.entries(poseInputs)){$(id).disabled=!movable;$(id).value=movable?layout[selectedPart][key]:'';}$('applyPose').disabled=$('resetPart').disabled=!movable;}
function saveLocal(){let saved=false;try{saved=storeLayout(window.localStorage,layout)}catch{}$('layoutStatus').textContent=saved?'Saved locally in this browser.':'Local storage unavailable. Save JSON to keep this layout.';}
function applyLayout(){spatialView?.setLayout(layout,{snap:$('layoutSnap').checked});updatePoseForm();saveLocal();}

for(const [id,title] of Object.entries(partNames)) {const option=document.createElement('option');option.value=id;option.textContent=title;$('partPicker').append(option)}
function showSelection(id){selectedPart=id;$('partPicker').value=id;if(design)updatePoseForm();if(run)renderInspector(run.frames[Number($('seek').value)])}
try { spatialView=createWebGLView($('scene'),{onSelect:showSelection,onLayout:(id,pose)=>{layout={...layout,[id]:pose};updatePoseForm();saveLocal()}}); $('renderMode').textContent='3D · WebGL'; }
catch { const old=$('scene'),replacement=old.cloneNode(false);old.replaceWith(replacement);replacement.dataset.renderer='fallback';$('renderMode').textContent='2D projected fallback'; $('resetCamera').disabled=true; $('renderStyle').disabled=true; $('assemblyDrawing').disabled=true; $('designMode').disabled=true; $('sceneNote').textContent='Projected fallback · no orbit controls. The behavioral simulation and trace export still work.'; }
function latestAt(rows, timeUs) {
  let lo = 0, hi = rows.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (rows[mid].timeUs <= timeUs) lo = mid + 1;
    else hi = mid;
  }
  return lo ? rows[lo - 1].value : '—';
}
function renderInspector(frame){
  if(design){$('partTitle').textContent=partNames[selectedPart]||partNames.robot;const movable=movableParts.includes(selectedPart);$('partNote').textContent=movable?'Editable assembly placement.':'Select a movable component to change its placement.';$('partNote').hidden=false;return;}
  const {title,rows,note}=inspectPart(selectedPart,frame,{fault:run.fault??$('fault').value,replay:isReplay});
  $('partTitle').textContent=title;$('partNote').textContent=note;$('partNote').hidden=!note;
  $('telemetry').replaceChildren(...rows.map(([label,value])=>{const row=document.createElement('div'),name=document.createElement('span'),reading=document.createElement('strong');name.textContent=label;reading.textContent=value;row.append(name,reading);return row}));
}
function render(index) {
  if(!run)return;
  const frame = run.frames[index];
  $('seek').value = index;
  const viewOptions={fault:run.fault ?? $('fault').value,camera:$('camera').value,theme:document.documentElement.dataset.theme,style:$('renderStyle').value};
  if(spatialView)spatialView.render(frame,viewOptions);else drawScene($('scene'),frame,viewOptions);
  $('timeValue').textContent = `${(frame.timeUs/1e6).toFixed(2)} s`;
  renderInspector(frame);
  $('readout').textContent = [
    `${(frame.timeUs/1e6).toFixed(2)} s · Supply ${frame.voltage.toFixed(2)} V · lateral offset ${(frame.y*100).toFixed(1)} cm`,
    `Left / right: ${frame.leftCurrent.toFixed(2)} / ${frame.rightCurrent.toFixed(2)} A · ${frame.leftTicks} / ${frame.rightTicks} encoder ticks`,
    `Sensors: ${frame.leftSensor.toFixed(2)} / ${frame.rightSensor.toFixed(2)} · Duties: ${frame.leftDuty.toFixed(2)} / ${frame.rightDuty.toFixed(2)}`,
    ...(isReplay ? [`Uno ADC A0 / A1: ${latestAt(adc[0], frame.timeUs)} / ${latestAt(adc[1], frame.timeUs)} counts`] : []),
  ].join('\n');
}
function stop() { cancelAnimationFrame(animation); playing = false; $('play').textContent = 'Play'; }
const settings = () => Object.fromEntries(['fault','surface','payload'].map(id => [id,$(id).value]));
function showRun(candidate, replay) {
  stop();
  run = candidate;
  isReplay = replay;
  if (replay) adc = ['A0','A1'].map(pin => run.firmwareTrace.filter(p => p?.source === pin &&
    p.quantity === 'adc' && Number.isSafeInteger(p.timeUs) && p.timeUs >= 0 &&
    Number.isInteger(p.value) && p.value >= 0 && p.value <= 1023).sort((a,b) => a.timeUs-b.timeUs));
  $('seek').max = run.frames.length - 1;
  $('resetReplay').hidden = !replay;
  for (const id of ['fault','surface','payload']) $(id).disabled = replay;
  $('replayStatus').textContent = replay ? 'Compiled Uno replay · '+run.fault : '';
  render(0);
}
function reset() { $('replay').value = ''; showRun(runScenario(settings()), false); }
const frameKeys = ['x','y','heading','voltage','leftCurrent','rightCurrent','leftTicks','rightTicks','leftSensor','rightSensor','leftDuty','rightDuty'];
let openGeneration = 0;
$('replay').addEventListener('change', async () => {
  const file = $('replay').files[0];
  const gen = ++openGeneration;
  if (!file) return;
  try {
    if (file.size > 12_000_000) throw Error('Replay is too large.');
    const data = JSON.parse(await file.text());
    if (gen !== openGeneration) return;
    if (data?.format !== 'fluxbench-uno-robot-replay-v1' || data?.controller !== 'compiled-uno' ||
        !['none','weak-battery','left-sensor-open'].includes(data.fault) ||
        !Array.isArray(data.firmwareTrace) || !Array.isArray(data.frames) || data.frames.length < 1 || data.frames.length > 10_000 ||
        !data.frames.every((f, i) => f && f.timeUs === stepUs * (i+1) && frameKeys.every(k => Number.isFinite(f[k])))) {
      throw Error('Invalid compiled Uno replay.');
    }
    showRun(data, true);
  } catch (error) {
    if (gen === openGeneration) $('replayStatus').textContent = error.message;
  }
});
$('resetReplay').addEventListener('click', () => { ++openGeneration; reset(); });
function animate(t) {
  if (!playing) return;
  if (started === undefined) started = t - Number($('seek').value) * 10;
  const i = Math.min(run.frames.length-1, Math.floor((t-started)/10));
  render(i);
  if (i < run.frames.length-1) animation = requestAnimationFrame(animate);
  else stop();
}
for (const id of ['fault','surface','payload']) $(id).addEventListener('change',reset);
$('seek').addEventListener('input', () => {if(design)return;stop(); render(Number($('seek').value));});
$('play').addEventListener('click', () => {
  if(design)return;
  if (playing) {stop();return;}
  if (Number($('seek').value) === run.frames.length-1) render(0);
  started = undefined;
  playing = true;
  $('play').textContent = 'Pause';
  animation = requestAnimationFrame(animate);
});
$('download').addEventListener('click', () => {
  const file = new Blob([JSON.stringify(isReplay ? run : {...settings(),...run})],{type:'application/json'});
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url; a.download = 'fluxbench-robotics-trace.json'; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});
new ResizeObserver(() => render(Number($('seek').value))).observe($('scene'));
reset();

$('camera').addEventListener('change',()=>render(Number($('seek').value)));
$('renderStyle').addEventListener('change',()=>render(Number($('seek').value)));
$('partPicker').addEventListener('change',()=>{showSelection($('partPicker').value);spatialView?.selectPart(selectedPart,{notify:false})});
$('resetCamera').addEventListener('click',()=>spatialView?.reset());
$('showInspector').addEventListener('click',()=>{$('robotInspector').hidden=!$('robotInspector').hidden;$('showInspector').setAttribute('aria-pressed',String(!$('robotInspector').hidden))});
mountSuite({themeButton:$('suiteTheme'),sideButton:$('suitePanel'),onTheme:()=>render(Number($('seek').value))});

$('designMode').addEventListener('click',()=>{
  if(!spatialView)return;stop();design=!design;++openGeneration;
  ++layoutGeneration;if(design){$('camera').value='focus';if(selectedPart==='harness'){showSelection('robot');spatialView.selectPart('robot',{notify:false});}}
  $('designMode').textContent=design?'Back to simulation':'Edit layout';$('designMode').setAttribute('aria-pressed',String(design));$('workspaceMode').textContent=design?'Assembly design only':'Behavioral simulation';$('inspectorMode').textContent=design?'Design only':'Simulation';
  $('layoutEditor').hidden=!design;for(const id of ['testConditions','firmwareExport','telemetry','readout','robotTimeline','replayStatus','play'])$(id).hidden=design;
  $('camera').querySelector('[value="track"]').disabled=design;$('partPicker').querySelector('[value="harness"]').disabled=design;
  $('sceneNote').textContent=design?'Design only · Drag a movable component to relocate it on the X/Z plane. Drag empty space to orbit. No simulation or wiring validation.':'Behavioral controller; replay supports compiled Uno runs. Idealized motor, battery and surface; Mesh geometry is illustrative, not a mechanical CAD model. Click any part to inspect it. Drag to orbit, scroll to zoom.';
  spatialView.setDesign(design);spatialView.setLayout(layout,{snap:$('layoutSnap').checked});if(design)updatePoseForm();render(Number($('seek').value));
});
$('layoutSnap').addEventListener('change',()=>spatialView?.setLayout(layout,{snap:$('layoutSnap').checked}));
$('layoutForm').addEventListener('submit',event=>{event.preventDefault();if(!design||!movableParts.includes(selectedPart))return;const pose=Object.fromEntries(Object.entries(poseInputs).map(([k,id])=>[k,$(id).valueAsNumber]));try{layout={...layout,[selectedPart]:clampPose(pose,$('layoutSnap').checked)};applyLayout()}catch(error){$('layoutStatus').textContent=error.message}});
$('resetPart').addEventListener('click',()=>{if(design&&movableParts.includes(selectedPart)){layout={...layout,[selectedPart]:emptyLayout()[selectedPart]};applyLayout()}});
$('resetLayout').addEventListener('click',()=>{if(design){layout=emptyLayout();applyLayout()}});
$('saveLayout').addEventListener('click',()=>{if(!design)return;const url=URL.createObjectURL(new Blob([encodeLayout(layout)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download='fluxbench-assembly-layout.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)});
let layoutGeneration=0;
$('openLayout').addEventListener('change',async()=>{const file=$('openLayout').files[0],gen=++layoutGeneration;if(!design||!file)return;try{if(file.size>50000)throw Error('Layout is too large.');const next=parseLayout(await file.text());if(!design||gen!==layoutGeneration)return;layout=next;applyLayout()}catch(error){if(design&&gen===layoutGeneration)$('layoutStatus').textContent=error.message}finally{$('openLayout').value=''}});

$('assemblyDrawing').addEventListener('click',()=>{
  if(!spatialView)return;
  try{const {dataUrl,mm}=spatialView.drawing();$('drawingEnvelope').textContent=`${mm.length.toFixed(1)} × ${mm.width.toFixed(1)} × ${mm.height.toFixed(1)} mm (L × W × H)`;$('drawingEnvelope').dataset.length=String(mm.length);$('drawingImage').src=dataUrl;$('drawingSave').href=dataUrl;$('drawingStatus').textContent='';$('drawingDialog').showModal();}
  catch(error){$('drawingStatus').textContent='Drawing unavailable: '+error.message;}
});
$('drawingClose').addEventListener('click',()=>$('drawingDialog').close());
