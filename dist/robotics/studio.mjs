import {runScenario,stepUs} from './model.mjs';
import {drawScene} from './view.mjs';
import {mountSuite} from '../suite/shell.mjs';
import {partNames,inspectPart} from './part-inspector.mjs';
import {movableParts,emptyLayout,loadSavedLayout,storeLayout,parseLayout,encodeLayout,clampPose} from './assembly-layout.mjs';
import {catalog,maxParts,emptyProject,addPart,projectStorageKey} from './component-project.mjs';
import {renderSchematic} from './schematic.mjs';
import {terminals,endpointKey,edgeKey,connectedNets,validateWires,parseConnectedProject,encodeConnectedProject,storeConnectedProject,exportConnectivity} from './connectivity.mjs';
const $ = id => document.getElementById(id);
let run, isReplay = false, playing = false, started, animation = 0, adc = [];
let spatialView,selectedPart='robot',design=false,custom=false,layout=emptyLayout(),project=emptyProject(),wires=[];
let observedProject=null;
try{layout=loadSavedLayout(window.localStorage);observedProject=window.localStorage.getItem(projectStorageKey);if(observedProject!==null)({parts:project,wires}=parseConnectedProject(observedProject))}catch{}
let schematic=false,pendingTerminal=null,branchTerminal=null,drawingBusy=false;
// Mount lightweight appearance and controls before downloading or initializing the GPU renderer.
mountSuite({themeButton:$('suiteTheme'),sideButton:$('suitePanel'),onTheme:()=>render(Number($('seek').value))});
for(const id of ['resetCamera','renderStyle','assemblyDrawing','designMode','customMode'])$(id).disabled=true;
$('scene').dataset.renderer='loading';
let sharedStudio=new URLSearchParams(location.search).get('studio');
if(!['electronics','robotics-design'].includes(sharedStudio))sharedStudio=null;
function updateStudioChrome(){
  const electronics=custom&&sharedStudio==='electronics';
  $('studioDomain').textContent=electronics?'Electronics':'Robotics';
  $('workspaceTitle').textContent=custom?(electronics?'Robot wiring project':'Design project'):'Line follower';
  document.title=electronics?'FluxBench • Electronics wiring':'FluxBench • Robotics';
  $('electronicsNav').href=custom?'?studio=electronics':'../#lab';$('roboticsNav').href=custom?'?studio=robotics-design':'./';
  if(electronics){$('electronicsNav').setAttribute('aria-current','page');$('roboticsNav').removeAttribute('aria-current')}
  else{$('roboticsNav').setAttribute('aria-current','page');$('electronicsNav').removeAttribute('aria-current')}
  $('sharedStudio').hidden=!custom;$('sharedStudio').disabled=electronics&&!spatialView;
  $('sharedStudio').textContent=electronics?'Open in Robotics (3D)':'Open in Electronics';
  $('sharedNote').hidden=!custom;$('openWorkbench').hidden=!electronics;
  $('schematicToggle').hidden=!custom||electronics;
  $('customMode').textContent=electronics?'Exit shared design':'Back to simulation';
  if(!custom)$('customMode').textContent='Build project';
}
function switchStudio(studio){
  sharedStudio=studio;
  const url=new URL(location.href);
  if(studio)url.searchParams.set('studio',studio);else url.searchParams.delete('studio');
  try{history.replaceState(null,'',url)}catch{}
  updateStudioChrome();
  if(custom)setSchematic(studio==='electronics');
}
$('sharedStudio').addEventListener('click',()=>switchStudio(sharedStudio==='electronics'?'robotics-design':'electronics'));
$('electronicsNav').addEventListener('click',event=>{if(custom&&!event.ctrlKey&&!event.metaKey&&!event.shiftKey&&!event.altKey){event.preventDefault();switchStudio('electronics')}});
$('roboticsNav').addEventListener('click',event=>{if(custom&&!event.ctrlKey&&!event.metaKey&&!event.shiftKey&&!event.altKey){event.preventDefault();if(spatialView)switchStudio('robotics-design')}});
const poseInputs={x:'layoutX',y:'layoutY',z:'layoutZ',yaw:'layoutYaw'};
function currentPart(){return project.find(p=>p.id===selectedPart)}
function movable(){return custom?!!currentPart():movableParts.includes(selectedPart)}
function partTitle(id){const p=project.find(p=>p.id===id);return custom?(p?catalog[p.type]+' · #'+p.id.slice(1):'Design project'):(partNames[id]||partNames.robot)}
function updatePoseForm(){const editable=movable(),pose=custom?currentPart()?.pose:layout[selectedPart];for(const [key,id] of Object.entries(poseInputs)){$(id).disabled=!editable;$(id).value=editable?pose[key]:'';}$('applyPose').disabled=$('resetPart').disabled=!editable;$('removeComponent').disabled=!custom||!editable;$('layoutForm').hidden=custom&&!editable;$('poseNote').hidden=custom&&!editable;}
function refreshShared(current,message){
  const next=current===null?{parts:emptyProject(),wires:[]}:parseConnectedProject(current);
  observedProject=current;project=next.parts;wires=next.wires;
  if(custom){
    ++layoutGeneration;pendingTerminal=branchTerminal=null;spatialView?.cancelDrag();populateParts();
    spatialView?.setProject(project,{snap:$('layoutSnap').checked,connections:wires});
    showSelection(selectedPart);spatialView?.selectPart(selectedPart,{notify:false});
    $('layoutStatus').textContent=message;
  }
}
function saveLocal(){
  let saved=false;
  try{
    if(custom){
      const storage=window.localStorage,current=storage.getItem(projectStorageKey);
      if(current!==observedProject){
        try{refreshShared(current,'Another tab changed the project. Its newer version was loaded; repeat your edit.')}
        catch{$('layoutStatus').textContent='Another tab changed the project to invalid data. Save JSON before reloading.'}
        return false;
      }
      saved=storeConnectedProject(storage,project,wires);
      if(saved)observedProject=encodeConnectedProject(project,wires);
    }else saved=storeLayout(window.localStorage,layout);
  }catch{}
  $('layoutStatus').textContent=saved?'Saved locally in this browser.':'Local storage unavailable. Save JSON to keep this layout.';
  return saved;
}
function applyLayout(){if(custom)spatialView?.setProject(project,{snap:$('layoutSnap').checked,connections:wires});else spatialView?.setLayout(layout,{snap:$('layoutSnap').checked});updatePoseForm();const saved=saveLocal();populateConnections();refreshSchematic();return saved;}
function populateConnections(){
  const labels=new Map(project.flatMap(p=>terminals[p.type].map(t=>[p.id+'/'+t.id,partTitle(p.id)+' · '+t.id+' ('+t.kind+')'])));
  const used=new Set(wires.flatMap(w=>[endpointKey(w.from),endpointKey(w.to)]));
  const nets=connectedNets(project,wires),netByEnd=new Map(nets.flatMap(n=>n.endpoints.map(e=>[endpointKey(e),n.id.toUpperCase()])));
  const options=[...labels].map(([key,label])=>[key,label+(used.has(key)?' · '+netByEnd.get(key):'')]);
  const fill=(id,items)=>{$(id).replaceChildren(...items.map(([value,label])=>new Option(label,value)))};
  fill('wireFrom',options);fill('wireTo',options);if(options.length>1)$('wireTo').selectedIndex=1;
  const previous=$('wirePicker').value,hadWires=$('wirePicker').options.length>1;
  const items=wires.map((w,i)=>[edgeKey(w),'W'+(i+1)+' · '+netByEnd.get(endpointKey(w.from))+' · '+endpointKey(w.from)+' ↔ '+endpointKey(w.to)]);
  fill('wirePicker',[['','Choose wire…'],...items]);
  if(items.some(([id])=>id===previous))$('wirePicker').value=previous;
  else if(!hadWires&&items.length)$('wirePicker').value=items[0][0];
  $('wireStatus').textContent=wires.length+' wire(s); '+nets.length+' net(s); '+(labels.size-used.size)+' open terminals. Topology only.';
  $('connectWire').disabled=options.length<2||wires.length>=64;$('removeWire').disabled=!$('wirePicker').value;$('exportConnectivity').disabled=!project.length;
}
function refreshSchematic(){
  if(!schematic||!custom)return;
  const options=[...$('wireFrom').options].map(o=>o.value);
  if(!options.includes(pendingTerminal))pendingTerminal=null;
  if(!options.includes(branchTerminal))branchTerminal=null;
  $('cancelTerminal').disabled=!pendingTerminal;
  $('branchWire').disabled=!branchTerminal||!!pendingTerminal||wires.length>=64;
  renderSchematic($('schematicGraph'),project,wires,{selected:selectedPart,pending:pendingTerminal,selectedWire:$('wirePicker').value,onPart:id=>{showSelection(id);spatialView?.selectPart(id,{notify:false})},onPort:key=>{
    const incident=wires.filter(w=>endpointKey(w.from)===key||endpointKey(w.to)===key);
    if(!pendingTerminal){
      if(incident.length){
        branchTerminal=key;
        if(incident.length===1)selectWire(edgeKey(incident[0]),key);
        else{
          $('wirePicker').value='';$('removeWire').disabled=true;
          $('robotInspector').hidden=false;$('showInspector').setAttribute('aria-pressed','true');$('connectionEditor').open=true;
          $('schematicStatus').textContent=key+' has '+incident.length+' wires. Select an individual wire to remove it, or start another wire.';refreshSchematic();
        }
        return;
      }
      pendingTerminal=key;branchTerminal=null;showSelection(key.split('/')[0]);spatialView?.selectPart(selectedPart,{notify:false});$('schematicStatus').textContent='First terminal: '+key+'. Choose another compatible terminal.';refreshSchematic();return;
    }
    try{const endpoint=value=>{const [part,port]=value.split('/');return {part,port}};wires=validateWires(project,[...wires,{from:endpoint(pendingTerminal),to:endpoint(key)}]);pendingTerminal=branchTerminal=null;const saved=applyLayout();$('schematicStatus').textContent=saved?'Connection added. Topology only.':'Check project storage status.'}catch(error){$('schematicStatus').textContent=error.message}
  },onWire:selectWire});
}
function selectWire(key,terminal=null){
  pendingTerminal=null;branchTerminal=terminal;
  $('robotInspector').hidden=false;$('showInspector').setAttribute('aria-pressed','true');$('connectionEditor').open=true;
  $('wirePicker').value=key;$('removeWire').disabled=!$('wirePicker').value;
  $('schematicStatus').textContent='Wire selected. Use Remove wire to delete only that segment.'+(terminal?' Or start another wire from '+terminal+'.':'');refreshSchematic();
}
function setSchematic(enabled){schematic=custom&&enabled;pendingTerminal=branchTerminal=null;$('schematicToggle').hidden=!custom||sharedStudio==='electronics';$('schematicToggle').setAttribute('aria-pressed',String(schematic));$('schematicToggle').textContent=schematic?'3D view':'Schematic view';$('scene').hidden=schematic;$('schematicPane').hidden=!schematic;for(const id of ['camera','renderStyle'])$(id).parentElement.hidden=schematic;$('resetCamera').hidden=schematic;$('assemblyDrawing').disabled=drawingBusy||schematic||!spatialView||(custom&&!project.length);$('renderMode').textContent=schematic?'Schematic topology':spatialView?'3D · WebGL':'2D projected fallback';if(custom)$('sceneNote').textContent=schematic?'Design only · Select components or link compatible terminals. Crossings are not junctions. No electrical validation.':'Design only · Drag a movable component to relocate it on the X/Z plane. Drag empty space to orbit. No simulation or wiring validation.';if(schematic){$('schematicStatus').textContent='Crossings are not junctions. Match N labels. Select an occupied terminal to branch.';refreshSchematic()}else if(run)render(Number($('seek').value));}
$('schematicToggle').addEventListener('click',()=>setSchematic(!schematic));
$('cancelTerminal').addEventListener('click',()=>{pendingTerminal=branchTerminal=null;$('schematicStatus').textContent='Terminal selection cancelled.';refreshSchematic()});
$('branchWire').addEventListener('click',()=>{if(!branchTerminal)return;pendingTerminal=branchTerminal;branchTerminal=null;$('schematicStatus').textContent='First terminal: '+pendingTerminal+'. Choose another compatible terminal.';refreshSchematic()});
function readEndpoint(id){const [part,port]=$(id).value.split('/');return {part,port}}
$('connectWire').addEventListener('click',()=>{if(!custom)return;try{wires=validateWires(project,[...wires,{from:readEndpoint('wireFrom'),to:readEndpoint('wireTo')}]);applyLayout()}catch(error){$('wireStatus').textContent=error.message}});
$('wirePicker').addEventListener('change',()=>{$('removeWire').disabled=!$('wirePicker').value;refreshSchematic()});
$('removeWire').addEventListener('click',()=>{const key=$('wirePicker').value;if(!custom||!key||!wires.some(w=>edgeKey(w)===key))return;wires=wires.filter(w=>edgeKey(w)!==key);pendingTerminal=branchTerminal=null;const saved=applyLayout();if(schematic)$('schematicStatus').textContent=saved?'Connection removed. Topology only.':'Check project storage status.'});
$('exportConnectivity').addEventListener('click',()=>{if(!custom)return;const url=URL.createObjectURL(new Blob([JSON.stringify(exportConnectivity(project,wires),null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download='fluxbench-connectivity.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)});
function populateParts(){
  const entries=custom?[['robot','Design project'],...project.map(p=>[p.id,partTitle(p.id)])]:Object.entries(partNames);
  $('partPicker').replaceChildren(...entries.map(([id,title])=>{const option=document.createElement('option');option.value=id;option.textContent=title;return option}));
  if(!entries.some(([id])=>id===selectedPart))selectedPart='robot';$('partPicker').value=selectedPart;
  if(!custom)$('partPicker').querySelector('[value="harness"]').disabled=design;
  $('projectCount').textContent=project.length?project.length+' / '+maxParts+' components':'Empty workbench. Choose a component to get started.';
  $('addComponent').disabled=project.length>=maxParts;$('assemblyDrawing').disabled=drawingBusy||schematic||!spatialView||(custom&&!project.length);
  $('resetLayout').disabled=custom&&!project.length;populateConnections();
}
for(const [id,title] of Object.entries(catalog)){const option=document.createElement('option');option.value=id;option.textContent=title;$('catalogPicker').append(option)}
function showSelection(id){selectedPart=id;$('partPicker').value=id;if(design)updatePoseForm();if(run)renderInspector(run.frames[Number($('seek').value)]);refreshSchematic()}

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
  if(spatialView){if(!schematic)spatialView.render(frame,viewOptions)}else if(!schematic)drawScene($('scene'),frame,viewOptions);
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
  $('replayStatus').textContent = replay ? 'Compiled Uno replay · '+run.fault+' · '+(run.payload ?? 'light')+' payload · '+(run.surface ?? 'smooth') : '';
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
const sceneObserver=new ResizeObserver(() => render(Number($('seek').value)));
sceneObserver.observe($('scene'));
reset();

$('camera').addEventListener('change',()=>render(Number($('seek').value)));
$('renderStyle').addEventListener('change',()=>render(Number($('seek').value)));
$('partPicker').addEventListener('change',()=>{showSelection($('partPicker').value);spatialView?.selectPart(selectedPart,{notify:false})});
$('resetCamera').addEventListener('click',()=>spatialView?.reset());
$('showInspector').addEventListener('click',()=>{$('robotInspector').hidden=!$('robotInspector').hidden;$('showInspector').setAttribute('aria-pressed',String(!$('robotInspector').hidden))});
function setWorkspace(mode){
  if(!spatialView&&!(mode==='custom'&&sharedStudio==='electronics'))return;stop();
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
  spatialView?.setCustom(custom);spatialView?.setDesign(design);
  if(custom)spatialView?.setProject(project,{snap:$('layoutSnap').checked,connections:wires});
  else spatialView?.setLayout(layout,{snap:$('layoutSnap').checked});
  populateParts();spatialView?.selectPart(selectedPart,{notify:false});if(design)updatePoseForm();if(!custom&&sharedStudio)switchStudio(null);updateStudioChrome();setSchematic(custom&&sharedStudio==='electronics');render(Number($('seek').value));
}
$('designMode').addEventListener('click',()=>setWorkspace(design?'simulation':'layout'));
$('customMode').addEventListener('click',()=>{if(custom&&!spatialView){location.href='../#lab';return;}setWorkspace(custom?'simulation':'custom')});
function selectNew(id){populateParts();if(id!=='robot'&&!project.some(p=>p.id===id))id='robot';showSelection(id);spatialView?.selectPart(id,{notify:false});}
$('addComponent').addEventListener('click',()=>{if(!custom)return;try{project=addPart(project,$('catalogPicker').value);const id=project.at(-1).id;applyLayout();selectNew(id)}catch(error){$('layoutStatus').textContent=error.message}});
$('removeComponent').addEventListener('click',()=>{if(!custom||!movable())return;project=project.filter(p=>p.id!==selectedPart);wires=wires.filter(w=>w.from.part!==selectedPart&&w.to.part!==selectedPart);applyLayout();selectNew('robot')});
$('layoutSnap').addEventListener('change',()=>{if(custom)spatialView?.setProject(project,{snap:$('layoutSnap').checked,connections:wires});else spatialView?.setLayout(layout,{snap:$('layoutSnap').checked})});
function setPose(pose){if(custom)project=project.map(p=>p.id===selectedPart?{...p,pose}:p);else layout={...layout,[selectedPart]:pose};applyLayout()}
$('layoutForm').addEventListener('submit',event=>{event.preventDefault();if(!design||!movable())return;const pose=Object.fromEntries(Object.entries(poseInputs).map(([k,id])=>[k,$(id).valueAsNumber]));try{setPose(clampPose(pose,$('layoutSnap').checked))}catch(error){$('layoutStatus').textContent=error.message}});
$('resetPart').addEventListener('click',()=>{if(design&&movable())setPose({x:0,y:0,z:0,yaw:0})});
$('resetLayout').addEventListener('click',()=>{if(!design)return;if(custom){if(project.length&&!window.confirm('Clear every component in the saved design project?'))return;project=emptyProject();wires=[];applyLayout();selectNew('robot')}else{layout=emptyLayout();applyLayout()}});
$('saveLayout').addEventListener('click',()=>{if(!design)return;const url=URL.createObjectURL(new Blob([custom?encodeConnectedProject(project,wires):encodeLayout(layout)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download=custom?'fluxbench-design-project.json':'fluxbench-assembly-layout.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)});
let layoutGeneration=0;
$('openLayout').addEventListener('change',async()=>{const file=$('openLayout').files[0],gen=++layoutGeneration,customAtOpen=custom;if(!design||!file)return;try{if(file.size>50000)throw Error('Layout is too large.');const source=await file.text();const next=customAtOpen?parseConnectedProject(source):parseLayout(source);if(!design||gen!==layoutGeneration)return;if(custom){project=next.parts;wires=next.wires;applyLayout();selectNew('robot')}else{layout=next;applyLayout()}}catch(error){if(design&&gen===layoutGeneration)$('layoutStatus').textContent=error.message}finally{$('openLayout').value=''}});

$('assemblyDrawing').addEventListener('click',async()=>{
  if(!spatialView||drawingBusy)return;
  const dialog=$('drawingDialog'),image=$('drawingImage'),save=$('drawingSave'),envelope=$('drawingEnvelope');
  drawingBusy=true;$('assemblyDrawing').disabled=true;
  dialog.dataset.state='pending';envelope.textContent='Rendering three orthographic views…';delete envelope.dataset.length;
  image.hidden=true;image.removeAttribute('src');save.hidden=true;save.removeAttribute('href');$('drawingStatus').textContent='';dialog.showModal();
  try{
    const result=await spatialView.drawing({cancelled:()=>!dialog.open});
    if(!result||!dialog.open)return;
    const {dataUrl,mm}=result;image.src=dataUrl;await image.decode();if(!dialog.open)return;
    envelope.textContent=`${mm.length.toFixed(1)} × ${mm.width.toFixed(1)} × ${mm.height.toFixed(1)} mm (L × W × H)`;envelope.dataset.length=String(mm.length);
    image.hidden=false;save.href=dataUrl;save.hidden=false;dialog.dataset.state='ready';
  }catch(error){if(dialog.open){envelope.textContent='Drawing unavailable: '+error.message;dialog.dataset.state='error';}}
  finally{drawingBusy=false;$('assemblyDrawing').disabled=schematic||!spatialView||(custom&&!project.length);}
});
$('drawingClose').addEventListener('click',()=>$('drawingDialog').close());

// A single origin-local design key is authoritative for both views. Refresh
// from storage without writing back; do not overwrite a newer tab's project.
window.addEventListener('storage',event=>{
  if(event.key!==projectStorageKey&&event.key!==null)return;
  try {
    const current=window.localStorage.getItem(projectStorageKey);
    if(current!==observedProject)refreshShared(current,'Updated from shared project in another tab.');
  }catch{if(custom)$('layoutStatus').textContent='Shared project update invalid; current design retained.'}
});
// The basic model and topology stay usable while the optional renderer loads.
if(sharedStudio==='electronics'){
  setWorkspace('custom');
  $('customMode').disabled=false;
}
let exiting=false;
window.addEventListener('pagehide',event=>{
  stop();
  // BFCache retains this document and its existing renderer on a back/forward.
  if(event.persisted)return;
  exiting=true;sceneObserver.disconnect();
  if($('drawingDialog').open)$('drawingDialog').close();
  spatialView?.dispose();spatialView=undefined;
});
async function initializeRenderer(){
  if(exiting)return;
  const projected=$('scene');
  let candidate;
  try {
    const {createWebGLView}=await import('./webgl-view.mjs');
    if(exiting)return;
    // The projected canvas already owns a 2D context; WebGL needs a fresh canvas.
    candidate=projected.cloneNode(false);
    projected.replaceWith(candidate);
    spatialView=createWebGLView(candidate,{onSelect:showSelection,onLayout:(id,pose)=>{layout={...layout,[id]:pose};updatePoseForm();saveLocal()},onProjectPose:(id,pose)=>{project=project.map(p=>p.id===id?{...p,pose}:p);updatePoseForm();saveLocal()}});
    sceneObserver.unobserve(projected);sceneObserver.observe(candidate);
    candidate.dataset.renderer='webgl';$('renderMode').textContent='3D · WebGL';
    for(const id of ['resetCamera','renderStyle','designMode','customMode'])$(id).disabled=false;
    if(custom){
      // The Electronics editor can already hold a pending terminal or file read.
      // Attach only the renderer; do not reset its live graph or UI generation.
      spatialView.setCustom(true);spatialView.setDesign(true);spatialView.setProject(project,{snap:$('layoutSnap').checked,connections:wires});spatialView.selectPart(selectedPart,{notify:false});
      updateStudioChrome();if(schematic)$('renderMode').textContent='Schematic topology';else render(Number($('seek').value));
    }else if(sharedStudio==='robotics-design')setWorkspace('custom');
    else{populateParts();spatialView.selectPart(selectedPart,{notify:false});render(Number($('seek').value));}
  }catch{
    spatialView?.dispose();spatialView=undefined;
    if(candidate?.isConnected){sceneObserver.unobserve(candidate);candidate.replaceWith(projected);sceneObserver.observe(projected);}
    projected.dataset.renderer='fallback';
    for(const id of ['resetCamera','renderStyle','assemblyDrawing','designMode','customMode'])$(id).disabled=true;
    if(custom&&sharedStudio==='electronics'){$('customMode').disabled=false;updateStudioChrome();$('renderMode').textContent='Schematic topology'}
    else{$('renderMode').textContent='2D projected fallback';$('sceneNote').textContent='Projected fallback · no orbit controls. The behavioral simulation and trace export still work.';render(Number($('seek').value));}
  }
}
// Give the browser a paint opportunity before GPU work can block its main thread.
requestAnimationFrame(()=>setTimeout(initializeRenderer,0));
