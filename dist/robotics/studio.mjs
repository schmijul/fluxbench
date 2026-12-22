import {runScenario,stepUs} from './model.mjs';
import {drawScene} from './view.mjs';
import {mountSuite} from '../suite/shell.mjs';
import {createWebGLView} from './webgl-view.mjs';
import {partNames,inspectPart} from './part-inspector.mjs';
import {movableParts,emptyLayout,loadSavedLayout,storeLayout,parseLayout,encodeLayout,clampPose} from './assembly-layout.mjs';
import {catalog,maxParts,emptyProject,addPart} from './component-project.mjs';
import {renderSchematic} from './schematic.mjs';
import {terminals,endpointKey,validateWires,parseConnectedProject,encodeConnectedProject,loadConnectedProject,storeConnectedProject,exportConnectivity} from './connectivity.mjs';
const $ = id => document.getElementById(id);
let run, isReplay = false, playing = false, started, animation = 0, adc = [];
let spatialView,selectedPart='robot',design=false,custom=false,layout=emptyLayout(),project=emptyProject(),wires=[];
try{layout=loadSavedLayout(window.localStorage);({parts:project,wires}=loadConnectedProject(window.localStorage))}catch{}
let schematic=false,pendingTerminal=null;
const poseInputs={x:'layoutX',y:'layoutY',z:'layoutZ',yaw:'layoutYaw'};
function currentPart(){return project.find(p=>p.id===selectedPart)}
function movable(){return custom?!!currentPart():movableParts.includes(selectedPart)}
function partTitle(id){const p=project.find(p=>p.id===id);return custom?(p?catalog[p.type]+' · #'+p.id.slice(1):'Design project'):(partNames[id]||partNames.robot)}
function updatePoseForm(){const editable=movable(),pose=custom?currentPart()?.pose:layout[selectedPart];for(const [key,id] of Object.entries(poseInputs)){$(id).disabled=!editable;$(id).value=editable?pose[key]:'';}$('applyPose').disabled=$('resetPart').disabled=!editable;$('removeComponent').disabled=!custom||!editable;$('layoutForm').hidden=custom&&!editable;$('poseNote').hidden=custom&&!editable;}
function saveLocal(){let saved=false;try{saved=custom?storeConnectedProject(window.localStorage,project,wires):storeLayout(window.localStorage,layout)}catch{}$('layoutStatus').textContent=saved?'Saved locally in this browser.':'Local storage unavailable. Save JSON to keep this layout.';}
function applyLayout(){if(custom)spatialView?.setProject(project,{snap:$('layoutSnap').checked,connections:wires});else spatialView?.setLayout(layout,{snap:$('layoutSnap').checked});updatePoseForm();saveLocal();populateConnections();refreshSchematic();}
function populateConnections(){
  const labels=new Map(project.flatMap(p=>terminals[p.type].map(t=>[p.id+'/'+t.id,partTitle(p.id)+' · '+t.id+' ('+t.kind+')'])));
  const used=new Set(wires.flatMap(w=>[endpointKey(w.from),endpointKey(w.to)]));
  const options=[...labels].filter(([key])=>!used.has(key));
  const fill=(id,items)=>{$(id).replaceChildren(...items.map(([value,label])=>new Option(label,value)))};
  fill('wireFrom',options);fill('wireTo',options);if(options.length>1)$('wireTo').selectedIndex=1;
  fill('wirePicker',wires.map((w,i)=>[String(i),labels.get(endpointKey(w.from))+' → '+labels.get(endpointKey(w.to))]));
  $('wireStatus').textContent=wires.length+' connection(s); '+(labels.size-used.size)+' open terminals. Topology only.';
  $('connectWire').disabled=options.length<2;$('removeWire').disabled=!wires.length;$('exportConnectivity').disabled=!project.length;
}
function refreshSchematic(){
  if(!schematic||!custom)return;
  const available=[...$('wireFrom').options].some(o=>o.value===pendingTerminal);
  if(!available)pendingTerminal=null;
  $('cancelTerminal').disabled=!pendingTerminal;
  renderSchematic($('schematicGraph'),project,wires,{selected:selectedPart,pending:pendingTerminal,onPart:id=>{showSelection(id);spatialView?.selectPart(id,{notify:false})},onPort:key=>{
    const usedIndex=wires.findIndex(w=>endpointKey(w.from)===key||endpointKey(w.to)===key);
    if(usedIndex>=0){selectWire(usedIndex);return;}
    if(!pendingTerminal){pendingTerminal=key;showSelection(key.split('/')[0]);spatialView?.selectPart(selectedPart,{notify:false});$('schematicStatus').textContent='First terminal: '+key+'. Choose another open terminal.';refreshSchematic();return;}
    try{const endpoint=value=>{const [part,port]=value.split('/');return {part,port}};wires=validateWires(project,[...wires,{from:endpoint(pendingTerminal),to:endpoint(key)}]);pendingTerminal=null;applyLayout();$('schematicStatus').textContent='Connection added. Topology only.'}catch(error){$('schematicStatus').textContent=error.message}
  },onWire:selectWire});
}
function selectWire(index){pendingTerminal=null;refreshSchematic();$('robotInspector').hidden=false;$('showInspector').setAttribute('aria-pressed','true');$('connectionEditor').open=true;$('wirePicker').value=String(index);$('schematicStatus').textContent='Link selected. Use Remove wire in Connections to delete it.';}
function setSchematic(enabled){schematic=custom&&enabled;pendingTerminal=null;$('schematicToggle').hidden=!custom;$('schematicToggle').setAttribute('aria-pressed',String(schematic));$('schematicToggle').textContent=schematic?'3D view':'Schematic view';$('scene').hidden=schematic;$('schematicPane').hidden=!schematic;for(const id of ['camera','renderStyle'])$(id).parentElement.hidden=schematic;$('resetCamera').hidden=schematic;$('assemblyDrawing').disabled=schematic||!spatialView||(custom&&!project.length);$('renderMode').textContent=schematic?'Schematic topology':spatialView?'3D · WebGL':'2D projected fallback';if(custom)$('sceneNote').textContent=schematic?'Design only · Select components or link two unused terminals. Crossings are not junctions. No electrical validation.':'Design only · Drag a movable component to relocate it on the X/Z plane. Drag empty space to orbit. No simulation or wiring validation.';if(schematic){$('schematicStatus').textContent='Crossings are not junctions. Match N labels. Topology only.';refreshSchematic()}else if(run)render(Number($('seek').value));}
$('schematicToggle').addEventListener('click',()=>setSchematic(!schematic));
$('cancelTerminal').addEventListener('click',()=>{pendingTerminal=null;$('schematicStatus').textContent='Terminal selection cancelled.';refreshSchematic()});
function readEndpoint(id){const [part,port]=$(id).value.split('/');return {part,port}}
$('connectWire').addEventListener('click',()=>{if(!custom)return;try{wires=validateWires(project,[...wires,{from:readEndpoint('wireFrom'),to:readEndpoint('wireTo')}]);applyLayout()}catch(error){$('wireStatus').textContent=error.message}});
$('removeWire').addEventListener('click',()=>{if(!custom||!wires.length)return;wires=wires.filter((_,i)=>i!==Number($('wirePicker').value));applyLayout();if(schematic)$('schematicStatus').textContent='Connection removed. Topology only.'});
$('exportConnectivity').addEventListener('click',()=>{if(!custom)return;const url=URL.createObjectURL(new Blob([JSON.stringify(exportConnectivity(project,wires),null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download='fluxbench-connectivity.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)});
function populateParts(){
  const entries=custom?[['robot','Design project'],...project.map(p=>[p.id,partTitle(p.id)])]:Object.entries(partNames);
  $('partPicker').replaceChildren(...entries.map(([id,title])=>{const option=document.createElement('option');option.value=id;option.textContent=title;return option}));
  if(!entries.some(([id])=>id===selectedPart))selectedPart='robot';$('partPicker').value=selectedPart;
  if(!custom)$('partPicker').querySelector('[value="harness"]').disabled=design;
  $('projectCount').textContent=project.length?project.length+' / '+maxParts+' components':'Empty workbench. Choose a component to get started.';
  $('addComponent').disabled=project.length>=maxParts;$('assemblyDrawing').disabled=schematic||!spatialView||(custom&&!project.length);
  $('resetLayout').disabled=custom&&!project.length;populateConnections();
}
for(const [id,title] of Object.entries(catalog)){const option=document.createElement('option');option.value=id;option.textContent=title;$('catalogPicker').append(option)}
function showSelection(id){selectedPart=id;$('partPicker').value=id;if(design)updatePoseForm();if(run)renderInspector(run.frames[Number($('seek').value)]);refreshSchematic()}
try { spatialView=createWebGLView($('scene'),{onSelect:showSelection,onLayout:(id,pose)=>{layout={...layout,[id]:pose};updatePoseForm();saveLocal()},onProjectPose:(id,pose)=>{project=project.map(p=>p.id===id?{...p,pose}:p);updatePoseForm();saveLocal()}}); $('renderMode').textContent='3D · WebGL'; }
catch { const old=$('scene'),replacement=old.cloneNode(false);old.replaceWith(replacement);replacement.dataset.renderer='fallback';$('renderMode').textContent='2D projected fallback'; $('resetCamera').disabled=true; $('renderStyle').disabled=true; $('assemblyDrawing').disabled=true; $('designMode').disabled=true; $('customMode').disabled=true; $('sceneNote').textContent='Projected fallback · no orbit controls. The behavioral simulation and trace export still work.'; }
populateParts();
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
  if(design){$('partTitle').textContent=partTitle(selectedPart);$('partNote').textContent=movable()?'Editable assembly placement.':'Select a movable component to change its placement.';$('partNote').hidden=false;return;}
  const {title,rows,note}=inspectPart(selectedPart,frame,{fault:run.fault??$('fault').value,replay:isReplay});
  $('partTitle').textContent=title;$('partNote').textContent=note;$('partNote').hidden=!note;
  $('telemetry').replaceChildren(...rows.map(([label,value])=>{const row=document.createElement('div'),name=document.createElement('span'),reading=document.createElement('strong');name.textContent=label;reading.textContent=value;row.append(name,reading);return row}));
}
function render(index) {
  if(!run)return;
  const frame = run.frames[index];
  $('seek').value = index;
  const viewOptions={fault:run.fault ?? $('fault').value,camera:$('camera').value,theme:document.documentElement.dataset.theme,style:$('renderStyle').value};
  if(spatialView){if(!schematic)spatialView.render(frame,viewOptions)}else drawScene($('scene'),frame,viewOptions);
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

function setWorkspace(mode){
  if(!spatialView)return;stop();
  const wasCustom=custom;custom=mode==='custom';design=mode!=='simulation';++openGeneration;++layoutGeneration;
  if(design)$('camera').value='focus';
  if(wasCustom!==custom||selectedPart==='harness'&&design){selectedPart='robot';}
  $('workspaceTitle').textContent=custom?'Design project':'Line follower';
  $('designMode').hidden=custom;$('designMode').textContent=design?'Back to simulation':'Edit layout';$('designMode').setAttribute('aria-pressed',String(design&&!custom));
  $('customMode').textContent=custom?'Back to simulation':'Build project';$('customMode').setAttribute('aria-pressed',String(custom));
  $('workspaceMode').textContent=custom?'Custom design only':design?'Assembly design only':'Behavioral simulation';$('inspectorMode').textContent=design?'Design only':'Simulation';
  $('catalogPanel').hidden=!custom;$('connectionEditor').hidden=!custom;$('layoutEditor').hidden=!design;for(const id of ['testConditions','firmwareExport','telemetry','readout','robotTimeline','replayStatus','play'])$(id).hidden=design;
  $('camera').querySelector('[value="track"]').disabled=design;
  $('poseNote').textContent=custom?'Place parts using absolute workbench coordinates. Y is height above the work surface.':'Position offsets relative to the stock assembly. Drag movable components in 3D or enter exact offsets.';
  $('designNote').textContent=custom?'Generic terminal links only; physical routing, electrical ratings and dynamics are not validated. Simulation is the separate original example robot.':'Design only. Cables are hidden; fit, connections and dynamics are not validated. Switching to Simulation restores the original robot.';
  $('resetLayout').textContent=custom?'Clear project':'Reset layout';$('openLabel').textContent=custom?'Open saved project':'Open saved layout';$('layoutStatus').textContent='';
  $('sceneNote').textContent=design?'Design only · Drag a movable component to relocate it on the X/Z plane. Drag empty space to orbit. No simulation or wiring validation.':'Behavioral controller; replay supports compiled Uno runs. Idealized motor, battery and surface; Mesh geometry is illustrative, not a mechanical CAD model. Click any part to inspect it. Drag to orbit, scroll to zoom.';
  spatialView.setCustom(custom);spatialView.setDesign(design);
  if(custom)spatialView.setProject(project,{snap:$('layoutSnap').checked,connections:wires});
  else spatialView.setLayout(layout,{snap:$('layoutSnap').checked});
  populateParts();spatialView.selectPart(selectedPart,{notify:false});if(design)updatePoseForm();setSchematic(false);render(Number($('seek').value));
}
$('designMode').addEventListener('click',()=>setWorkspace(design?'simulation':'layout'));
$('customMode').addEventListener('click',()=>setWorkspace(custom?'simulation':'custom'));
function selectNew(id){populateParts();showSelection(id);spatialView.selectPart(id,{notify:false});}
$('addComponent').addEventListener('click',()=>{if(!custom)return;try{project=addPart(project,$('catalogPicker').value);applyLayout();selectNew(project.at(-1).id)}catch(error){$('layoutStatus').textContent=error.message}});
$('removeComponent').addEventListener('click',()=>{if(!custom||!movable())return;project=project.filter(p=>p.id!==selectedPart);wires=wires.filter(w=>w.from.part!==selectedPart&&w.to.part!==selectedPart);applyLayout();selectNew('robot')});
$('layoutSnap').addEventListener('change',()=>{if(custom)spatialView?.setProject(project,{snap:$('layoutSnap').checked,connections:wires});else spatialView?.setLayout(layout,{snap:$('layoutSnap').checked})});
function setPose(pose){if(custom)project=project.map(p=>p.id===selectedPart?{...p,pose}:p);else layout={...layout,[selectedPart]:pose};applyLayout()}
$('layoutForm').addEventListener('submit',event=>{event.preventDefault();if(!design||!movable())return;const pose=Object.fromEntries(Object.entries(poseInputs).map(([k,id])=>[k,$(id).valueAsNumber]));try{setPose(clampPose(pose,$('layoutSnap').checked))}catch(error){$('layoutStatus').textContent=error.message}});
$('resetPart').addEventListener('click',()=>{if(design&&movable())setPose({x:0,y:0,z:0,yaw:0})});
$('resetLayout').addEventListener('click',()=>{if(!design)return;if(custom){if(project.length&&!window.confirm('Clear every component in the saved design project?'))return;project=emptyProject();wires=[];applyLayout();selectNew('robot')}else{layout=emptyLayout();applyLayout()}});
$('saveLayout').addEventListener('click',()=>{if(!design)return;const url=URL.createObjectURL(new Blob([custom?encodeConnectedProject(project,wires):encodeLayout(layout)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download=custom?'fluxbench-design-project.json':'fluxbench-assembly-layout.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)});
let layoutGeneration=0;
$('openLayout').addEventListener('change',async()=>{const file=$('openLayout').files[0],gen=++layoutGeneration,customAtOpen=custom;if(!design||!file)return;try{if(file.size>50000)throw Error('Layout is too large.');const source=await file.text();const next=customAtOpen?parseConnectedProject(source):parseLayout(source);if(!design||gen!==layoutGeneration)return;if(custom){project=next.parts;wires=next.wires;applyLayout();selectNew('robot')}else{layout=next;applyLayout()}}catch(error){if(design&&gen===layoutGeneration)$('layoutStatus').textContent=error.message}finally{$('openLayout').value=''}});

$('assemblyDrawing').addEventListener('click',()=>{
  if(!spatialView)return;
  try{const {dataUrl,mm}=spatialView.drawing();$('drawingEnvelope').textContent=`${mm.length.toFixed(1)} × ${mm.width.toFixed(1)} × ${mm.height.toFixed(1)} mm (L × W × H)`;$('drawingEnvelope').dataset.length=String(mm.length);$('drawingImage').src=dataUrl;$('drawingSave').href=dataUrl;$('drawingStatus').textContent='';$('drawingDialog').showModal();}
  catch(error){$('drawingStatus').textContent='Drawing unavailable: '+error.message;}
});
$('drawingClose').addEventListener('click',()=>$('drawingDialog').close());
