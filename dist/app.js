import './suite/workbench.mjs';
import {isWiredPart,renderCircuitMeasurements} from './bench/wired-circuit.mjs';
import {mountSensorControls} from './bench/sensor-controls.js';
import {mountUnoFirmware,mountUnoCaptureProbe} from './bench/uno-firmware.mjs';
import { componentLabel, componentTitle, customComponentName, normalizeComponentName, MAX_COMPONENT_NAME_LENGTH } from './component-names.js';
import { mountProjectFiles } from './project/files.js';
import { parseProject } from './project/codec.js';
import {catalog,demo,solve,connectionError,readInput,pinInfo,rfCableModel} from './data.js';
import {createScene} from './scene.js';
import {mountLibrary} from './library.js';
import {compileSketch, DEFAULT_SKETCH} from './runtime.js';
import {createBlinkExample} from './examples/blink.js';
import {createFirExample} from './fpga/example.js';
import {mountFpgaPanel} from './fpga/panel.js';
import {mountFpgaWireProbe} from './fpga/wire-capture.js';
import {createButtonLedExample} from './examples/button-led.js';
import {mountBenchControls} from './bench/controls.js';
import {mountIqProbe} from './bench/iq-probe-view.mjs';
import {mountMeasurements} from './bench/measurement-view.js';

const $=id=>document.getElementById(id);
const paths={
 board:'<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M8 8h1m6 0h1m-8 4h1m6 0h1m-8 4h1m6 0h1"/>',
 help:'<circle cx="12" cy="12" r="9"/><path d="M9 9a3 3 0 0 1 6 0c0 2-3 2-3 5m0 2v.1"/>',save:'<path d="M4 3h13l4 4v14H3V3zm3 0v7h9V3M7 21v-7h10v7"/>',play:'<path d="m7 4 13 8-13 8Z" fill="currentColor" stroke="none"/>',stop:'<rect x="5" y="5" width="14" height="14" rx="2" fill="currentColor"/>',folder:'<path d="M3 6h7l2 3h9v11H3z"/>',cube:'<path d="m12 2 9 5v10l-9 5-9-5V7zm0 10 9-5m-9 5L3 7m9 5v10"/>',code:'<path d="m7 7-5 5 5 5m10-10 5 5-5 5M14 4l-4 16"/>',cursor:'<path d="m5 3 14 11-7 1-3 6z"/>',cable:'<circle cx="5" cy="18" r="2.5"/><circle cx="19" cy="6" r="2.5"/><path d="M5 15v-4q0-5 5-5h6"/>',orbit:'<ellipse cx="12" cy="12" rx="11" ry="5" transform="rotate(-28 12 12)"/><circle cx="12" cy="12" r="2"/>',fit:'<path d="M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6"/>',wave:'<path d="M1 12h5l3-7 4 14 3-9 2 2h5"/>',chevron:'<path d="m6 9 6 6 6-6"/>',library:'<path d="M3 4h4v16H3zm7 0h4v16h-4zm6 1 4-1 3 15-4 1z"/>'};
function icons(){document.querySelectorAll('i[data-icon]').forEach(i=>{if(paths[i.dataset.icon])i.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+paths[i.dataset.icon]+'</svg>'})}
const escapeHTML=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
import {legacyKey as storageKey,restore} from './studio/project.mjs';
import {mountHistory} from './studio/lab.mjs';
const blankProject = () => ({name:'Untitled bench', parts:[], wires:[], scripts:{}, selected:null});
const rfProject = () => ({...demo(), name:'RF Control'});
let state=blankProject();
try{const saved=restore(localStorage).lab;if(saved&&Array.isArray(saved.parts)&&saved.parts.every(p=>catalog[p.type])&&Array.isArray(saved.wires))state=saved}catch{}
// Starter component IDs identify legacy unnamed RF autosaves even after moving or rewiring them.
if (!state.name && demo().parts.every(expected => state.parts.some(p => p.id === expected.id && p.type === expected.type))) {
  state.name = 'RF Control';
}
state.selected=null;
let running=false,tab='links',tool='select',pending=null,clock=0,machines={},outputs={},history={},result=solve(state,{}),timer=0,lastTime=0,toastTimer;
for (const p of state.parts) {
  if (!Object.hasOwn(p, 'name')) continue;
  const name = customComponentName(p);
  if (name) p.name = name;
  else delete p.name;
}
const part=id=>state.parts.find(p=>p.id===id);
const boards=()=>state.parts.filter(p=>['arduino','esp32'].includes(p.type));
let scripts=state.scripts||(state.scripts={});
const fpgaOutputs = {};
let fpgaPanel;
let trackProject;
let savedSignature = projectSignature();
let fitOnWorkbench = false;
let nextId = 0;
let blinkProbing = false;
let liveInputs = {};
let benchControls;
let showAirPathBudget;
let breadboardMount;
let rfLinkMount;
let activeView = 'workbench';
let blankGuideDismissed = false;
const effectiveState = () => ({...state, inputs: {...state.inputs, ...liveInputs}});
const sensorControls = mountSensorControls($('sensorControls'), (p, key, value) => {
  p.props[key] = value;
  trackProject?.schedule();
  result = solve(effectiveState(), circuitOutputs());
  paint();
  if (tab === 'signals') renderPanel();
});
function updateControls() {
  benchControls?.update(effectiveState());
  benchControls?.sample({state: effectiveState(), outputs: circuitOutputs(), running, timeMs: clock});
}

function isBlink() { return state.name === 'Arduino Blink' && part('blink-uno')?.type === 'arduino' && part('blink-led')?.type === 'led'; }
function updateBlinkGuide() {
  const active = isBlink();
  $('blinkGuide').hidden = !active || activeView !== 'workbench';
  if (!active) return;
  $('connectBlinkGround').disabled = !!connectionError(state, ['blink-uno', 'GND'], ['blink-led', 'K']);
  $('blinkLedValue').textContent = running ? (result.active['blink-led'] ? 'on' : 'off') : '—';
  const value = outputs['blink-uno']?.[13];
  $('blinkProbeValue').textContent = !running ? 'not running' : !blinkProbing ? 'not probed' : value == null ? 'not driven' : (value ? 'HIGH' : 'LOW');
}
function replaceProject(next, { preserveView = false } = {}) {
  invalidate();
  measurements.clear();
  liveInputs = {}; benchControls?.reset(); blankGuideDismissed = false;
  state = next; state.selected = null; scripts = state.scripts ??= {};
  iqProbe.reset();
  pending = null; blinkProbing = false; machines = {}; outputs = {}; history = {}; clock = 0;
  setTool('select'); setPanel('links'); fitOnWorkbench = true;
  savedSignature = projectSignature(); if (!preserveView) setView('workbench'); refresh();
}
function chooseProject(next) {
  if (savedSignature !== projectSignature() && !window.confirm('Replace the current unsaved project?')) return;
  replaceProject(next()); $('projectDialog').close();
}


function projectSignature() {
  const {selected, ...project} = state;
  return JSON.stringify(project);
}

function circuitOutputs() {
  return {...outputs, ...fpgaOutputs};
}

function showFpgaOutputs(id, mask) {
  if (mask === null) delete fpgaOutputs[id];
  else {
    fpgaOutputs[id] = Object.fromEntries(
      Array.from({length: 8}, (_, bit) => ['GPIO_OUT' + bit, (mask >> bit) & 1])
    );
  }
  result = solve(effectiveState(), circuitOutputs());
  paint();
  if (tab === 'signals') renderPanel();
}

async function loadFirExample() {
  if (savedSignature !== projectSignature() &&
      !window.confirm('Replace the current unsaved circuit with the FIR demo?')) return false;
  const response = await fetch(new URL('./examples/fir.sv', import.meta.url));
  if (!response.ok) throw new Error('The bundled FIR source could not be opened.');
  const next = createFirExample(await response.text());
  replaceProject(next, {preserveView: true});
  return true;
}

function note(msg){const h=$('hint');h.textContent=msg;h.hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>h.hidden=true,3400)}
function invalidate(){
  unoControls.invalidate();
  if (running) stop();
  fpgaPanel?.invalidate();
  for (const id of Object.keys(fpgaOutputs)) delete fpgaOutputs[id];
  result = solve(effectiveState(), circuitOutputs());
  history = {};
}
function add(type,x,y){if(!catalog[type])return;invalidate();const id=type+'-'+Date.now().toString(36)+'-'+(++nextId);const clicked=x==null||y==null;const position=clicked?{x:state.parts.length?Math.max(...state.parts.map(p=>p.x))+180:0,y:0}:{x,y};state.parts.push({type,id,...position,props:{...catalog[type].props}});state.selected=id;refresh();if(clicked)scene.fit();setLibrary(false);note(catalog[type].name+' added')}
function select(id){state.selected=id;refresh()}
function connect(from,to){const err=connectionError(state,from,to);if(err)return err;invalidate();state.wires.push({id:'wire-'+Date.now().toString(36)+'-'+(++nextId),from,to,color:colorFor(from,to)});refresh();return null}
function pin(id,name){if(tool!=='wire')return;if(!pending){pending=[id,name];note(name+' selected · Click the destination pin');return}const to=[id,name],from=pending;pending=null;const err=connect(from,to);note(err || 'Connection added')}
function isRF(w){const pin=pinInfo(part(w.from[0])?.type,w.from[1]);return pin.domain==='rf'&&pin.direction==='out'}
function isIQ(wire) { return wire.from[1] === 'IQ_OUT'; }
function colorFor(from,to) {
  if ([from[1],to[1]].includes('GND') || from[1] === 'K' || to[1] === 'K') return '#494657';
  if (to[1] === 'VCC') return '#e24950';
  if (catalog[part(from[0])?.type]?.analog) return '#179985';
  if (isIQ({from,to})) return '#18a8af';
  return isRF({from,to}) ? '#9a75dd' : '#e8994e';
}
const measurements = mountMeasurements({
  panel: $('measurementPanel'), readouts: $('receiverReadouts'), target: $('measurementTarget'),
  position: $('measurementPosition'), positionRow: $('measurementPositionRow'), positionValue: $('measurementPositionValue'),
  onChange: paint, onMeasure: selectMeasurement, onEditCable: editCable,
});
const iqProbe = mountIqProbe({getState:()=>state,getResult:()=>result,
  getPoint:()=>measurements.current(),isWorkbench:()=>activeView==='workbench',
  onEditCable:editCable,
  onScopeOpen:()=>requestAnimationFrame(()=>scene.fit())});
const fpgaWireProbe = mountFpgaWireProbe($('measurementPanel'));
let unoCapture=null;
const unoProbe=mountUnoCaptureProbe($('measurementPanel'));
const unoControls=mountUnoFirmware({
  container:$('editor'),
  getTarget:()=>{
    const board=part($('board').value);
    return board ? {id:board.id,type:board.type,label:componentTitle(board)} : null;
  },
  getRevision:projectSignature,
  beforeRun(){if(running)stop();},
  onAvailability(available){$('loadUnoFirmwareExample').hidden=!available;},
  onCapture(data){unoCapture=data; paint()},
  onProbe(capture){setView('workbench');selectMeasurement({kind:'pin',id:capture.id,pin:'D13'});}
});
function selectMeasurement(point) {
  if (!point) return;
  if (tool !== 'select') setTool('select');
  state.selected = null;
  inspector();
  measurements.select(point);
  paint();
}
const scene=createScene($('canvas'),{
  onSelect:select,onMove:(id,x,y)=>{const p=part(id);if(p){p.x=x;p.y=y;paint()}},
  onPin:pin,onAdd:add,onZoom:n=>$('zoom').textContent=Math.round(n)+' %',
  onMeasure:selectMeasurement,onReceivers:positions=>measurements.receivers(positions),
});
function paint(){
  sensorControls.sample(result, running);
  showAirPathBudget?.();
  measurements.sample({state:effectiveState(),result,outputs:circuitOutputs(),running});
  iqProbe.render();
  fpgaWireProbe.render(fpgaPanel?.getWireCapture(), measurements.current());
  const firmware=unoProbe.render(measurements.current(),unoCapture);
  $('measurementCurrent').hidden=firmware;
  $('measurementPin').hidden=firmware;
  if(firmware){$('measurementPinned').hidden=true;$('measurementDelta').hidden=true;}
  scene.render({...state,active:result.active,measurements:measurements.points()});
}
function refresh(){
  sensorControls.build(state.parts);
  trackProject?.schedule();
  result = solve(effectiveState(), circuitOutputs());
  paint();
  $('projectTitle').textContent = state.name || 'Untitled bench';
  $('blankGuide').hidden = activeView !== 'workbench' || blankGuideDismissed || state.parts.length > 0;
  updateControls();
  $('count').textContent = state.parts.length + ' components';
  $('run').disabled = state.parts.length === 0;
  $('linkcount').textContent = state.wires.length;
  inspector();
  renderPanel();
  boardMenu();
  fpgaPanel?.refresh();
  updateBlinkGuide();
}
function boardMenu(){const last=$('board').value;$('board').replaceChildren(...boards().map(p=>new Option(componentTitle(p)+' · '+(state.parts.indexOf(p)+1),p.id)));if(part(last))$('board').value=last;showCode()}
function sketchFor(board) {
  return scripts[board.id] ?? (board.type === 'arduino' ? (state.code || DEFAULT_SKETCH) : defaultEsp());
}
function showCode() {
  unoControls.refresh();
  const board = part($('board').value);
  $('code').value = board ? sketchFor(board) : '';
  $('code').disabled = !board;
}
function inspector(){const p=part(state.selected),box=$('inspector');showAirPathBudget=undefined;box.hidden=!p||tool!=='select';box.classList.toggle('airpath-inspector',p?.type==='rfAirPath');if(box.hidden)return;box.replaceChildren();const h=document.createElement('h3');h.id='inspectorTitle';h.textContent=componentTitle(p);box.append(h);const close=document.createElement('button');close.className='close';close.textContent='×';close.setAttribute('aria-label','Close properties');close.onclick=()=>select(null);box.append(close);const desc=document.createElement('p');desc.textContent=p.type==='rfAirPath'?'Two antennas with a direct path.':catalog[p.type].description;box.append(desc);
 const nameLabel = document.createElement('label');
 nameLabel.textContent = 'Name';
 const nameInput = document.createElement('input');
 nameInput.type = 'text';
 nameInput.id = 'componentName';
 nameInput.maxLength = MAX_COMPONENT_NAME_LENGTH;
 nameInput.placeholder = catalog[p.type].name;
 nameInput.value = customComponentName(p);
 const nameStatus = document.createElement('p');
 nameStatus.id = 'componentNameStatus';
 nameStatus.setAttribute('role', 'status');
 nameStatus.hidden = true;
 nameInput.setAttribute('aria-describedby', nameStatus.id);
 nameInput.addEventListener('change', () => {
   let name;
   try { name = normalizeComponentName(nameInput.value); }
   catch (error) {
     nameInput.value = customComponentName(p);
     nameStatus.textContent = error.message;
     nameStatus.hidden = false;
     return;
   }
   nameStatus.hidden = true;
   nameInput.value = name;
   if (name) p.name = name;
   else delete p.name;
   h.textContent = componentTitle(p);
   // Rename only the presentation. Keep the simulation and selected probes live.
   paint(); renderPanel(); boardMenu(); benchControls?.update(effectiveState()); fpgaPanel?.refresh();
 });
 nameInput.addEventListener('keydown', event => {
   if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); nameInput.blur(); }
 });
 nameLabel.append(nameInput); box.append(nameLabel, nameStatus);
 if (p.type === 'usrp') {
   const open = document.createElement('button');
   open.type = 'button';
   open.className = 'secondary';
   open.textContent = 'Open RF Link experiment';
   open.title = 'Open the separate two-radio experiment without changing this project';
   open.onclick = () => setView('rf-link');
   box.append(open);
 }
 if (['fpga', 'iqSource', 'iqMonitor'].includes(p.type)) {
   const open = document.createElement('button');
   open.className = 'secondary';
   open.textContent = {fpga: 'Edit HDL', iqSource: 'Open I/Q settings', iqMonitor: 'View I/Q signals'}[p.type];
   open.onclick = () => {
     setView('fpga');
     const boardId = p.type === 'fpga' ? p.id : state.wires.find(wire =>
       p.type === 'iqSource'
         ? wire.from[0] === p.id && wire.to[1] === 'IQ_IN'
         : wire.to[0] === p.id && wire.from[1] === 'IQ_OUT'
     )?.[p.type === 'iqSource' ? 'to' : 'from'][0];
     fpgaPanel.activate(boardId);
   };
   box.append(open);
 }
 if (catalog[p.type].category === 'Sensors') {
   const edit = document.createElement('button');
   edit.className = 'secondary';
   edit.textContent = 'Adjust sensor input';
   edit.onclick = () => sensorControls.focus(p.id);
   box.append(edit);
 } else if (p.type === 'rfAirPath') mountAirPathInspector(box, p);
 else for(const [k,v] of Object.entries({...catalog[p.type].props,...p.props})){if(typeof v!=='number'||p.type==='fpga')continue;const label=document.createElement('label');label.textContent=({voltage:'Voltage (V)',clockMHz:'Clock (MHz)',frequencyHz:'Transmit carrier (Hz; scalar RF model)',centerMHz:'Band center (MHz)',passbandMHz:'Passband width (MHz)',rejectionDB:'Out-of-band loss (dB)',bandwidthHz:'Bandwidth (Hz)',txPower:'Transmit power (dBm)',noiseFigureDb:'RX noise figure (dB; I/Q runs)',rxFullScaleDbm:'RX full scale (dBm; SC16 I/Q runs)',gain:'Gain (dB)',attenuation:'Attenuation (dB)',enabled:'Enabled with EN disconnected (0/1)',pressed:'Pressed (0/1)',outputs:'Outputs',insertionLoss:'Insertion loss (dB)',forwardVoltage:'Forward voltage (V)',currentMA:'Rated current (mA)'})[k]??k;if(k==='value'&&isWiredPart(p.type))label.textContent=({resistor:'Resistance (Ω)',capacitor:'Capacitance (F)',dcSource:'Voltage (V)'})[p.type];const input=document.createElement('input');input.type='number';input.step='any';input.disabled=['clockMHz','voltage','outputs','currentMA','forwardVoltage','bandwidthHz'].includes(k);if(k==='frequencyHz'||p.type==='rfFilter')input.min='0';input.value=v;input.onchange=()=>{if(!Number.isFinite(input.valueAsNumber)||!input.validity.valid){input.value=v;return}if(p.type==='button')invalidate();p.props[k]=input.valueAsNumber;refresh()};label.append(input);box.append(label)}
 const del=document.createElement('button');del.className='remove';del.textContent='Remove component';del.onclick=()=>{invalidate();state.parts=state.parts.filter(x=>x!==p);state.wires=state.wires.filter(w=>w.from[0]!==p.id&&w.to[0]!==p.id);delete scripts[p.id];select(null)};box.append(del)}
function mountAirPathInspector(box, p) {
 const make = (tag, text, className) => {
   const el = document.createElement(tag);
   if (text) el.textContent = text;
   if (className) el.className = className;
   return el;
 };
 const get = key => p.props?.[key] ?? catalog.rfAirPath.props[key];
 const geometry = make('div', null, 'airpath-pair');
 const pattern = make('details', null, 'airpath-pattern');
 const plan = make('div', null, 'airpath-plan');
 plan.setAttribute('aria-hidden', 'true');
 const status = make('p', null, 'airpath-status');
 status.setAttribute('role', 'status');
 const budget = make('dl', null, 'airpath-budget');
 budget.setAttribute('aria-label', 'Free-space link budget');
 const fields = [
   ['distance', 'Separation'], ['carrier', 'Carrier'], ['input', 'RF IN'],
   ['loss', 'Free-space loss'], ['txGain', 'TX effective gain'], ['rxGain', 'RX effective gain'],
   ['output', 'RF OUT'],
 ];
 const values = {};
 for (const [key, title] of fields) {
   const row = make('div');
   values[key] = make('dd');
   values[key].id = 'airPath' + key[0].toUpperCase() + key.slice(1);
   row.append(make('dt', title), values[key]);
   budget.append(row);
 }
 const group = (title, side, entries) => {
   const fieldset = make('fieldset');
   fieldset.append(make('legend', title));
   for (const [suffix, title, min, max] of entries) {
     const key = side + suffix;
     const label = make('label', title);
     const input = make('input');
     input.type = 'number';
     input.step = 'any';
     input.required = true;
     if (min != null) input.min = String(min);
     if (max != null) input.max = String(max);
     input.value = get(key);
     input.onchange = () => {
       const value = input.valueAsNumber;
       if (!Number.isFinite(value) || !input.validity.valid || (suffix === 'BeamwidthDeg' && value <= 0)) {
         input.value = get(key);
         return;
       }
       (p.props ??= {})[key] = value;
       drawPlan();
       result = solve(effectiveState(), circuitOutputs());
       paint();
       if (tab === 'signals') renderPanel();
     };
     input.onkeydown = event => {
       if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); input.blur(); }
     };
     label.append(input);
     fieldset.append(label);
   }
   return fieldset;
 };
 const positionFields = [['XM','X (m)'], ['YM','Y (m)'], ['AzimuthDeg','Heading (°)']];
 const patternFields = [['GainDbi','Peak gain (dBi)'], ['BeamwidthDeg','Beamwidth (°)',0,360], ['FrontBackDb','Front/back (dB)',0]];
 geometry.append(group('TX', 'tx', positionFields), group('RX', 'rx', positionFields));
 const patterns = make('div', null, 'airpath-pair');
 patterns.append(group('TX pattern', 'tx', patternFields), group('RX pattern', 'rx', patternFields));
 pattern.append(make('summary', 'Antenna patterns'), make('p', '360° is omnidirectional; narrower beamwidths make heading matter.'), patterns);
 const distance = () => Math.hypot(get('rxXM') - get('txXM'), get('rxYM') - get('txYM'));
 function drawPlan() {
   const dx = get('rxXM') - get('txXM');
   const dy = get('rxYM') - get('txYM');
   const span = Math.max(Math.abs(dx), Math.abs(dy));
   const x = Number.isFinite(span) && span > 0 ? dx / span : 0;
   const y = Number.isFinite(span) && span > 0 ? dy / span : 0;
   const scale = x || y ? 1 / Math.max(Math.abs(x) / 157, Math.abs(y) / 31) : 0;
   const tx = [132 - x * scale / 2, 33 + y * scale / 2];
   const rx = [132 + x * scale / 2, 33 - y * scale / 2];
   const antenna = ([x, y], side, color, label) => {
     const degrees = get(side + 'AzimuthDeg') % 360;
     const shape = get(side + 'BeamwidthDeg') === 360
       ? '<circle r="8" fill="none" opacity=".55"/>'
       : `<path d="M4 0h12m-5-4 5 4-5 4" fill="none" transform="rotate(${-degrees})"/>`;
     return `<g transform="translate(${x} ${y})" fill="${color}" stroke="${color}">
       ${shape}<circle r="3" /><text x="0" y="${label === 'TX' ? -10 : 14}" text-anchor="middle" stroke="none">${label}</text>
     </g>`;
   };
   // This sketch fits the actual relative geometry to the inset; it never
   // reads or writes the component's unrelated workbench coordinates.
   plan.innerHTML = `<svg viewBox="0 0 264 64" focusable="false">
     <path d="M14 47V31m-3 3 3-3 3 3m-3 13h16m-3-3 3 3-3 3" fill="none" stroke="#847891"/>
     <text x="11" y="27" fill="#62546f">Y</text><text x="34" y="50" fill="#62546f">X</text>
     <line x1="${tx[0]}" y1="${tx[1]}" x2="${rx[0]}" y2="${rx[1]}" stroke="#9683ab" stroke-dasharray="3 4"/>
     ${antenna(tx, 'tx', '#5d3ec7', 'TX')}${antenna(rx, 'rx', '#16676a', 'RX')}
   </svg>`;
 }
 const headingNote = make('p', '0° points along +X; 90° along +Y. Moving the workbench card does not move the antennas.', 'airpath-note');
 const caveat = make('p', 'Scalar estimate only. No waveform or live transmission. Set cable loss on each RF cable.', 'airpath-note');
 box.append(plan, geometry, headingNote, status, budget, pattern, caveat);
 drawPlan();
 const fixed = (value, digits) => Math.abs(value) >= 1e5 ? value.toExponential(2) : value.toFixed(digits);
 const write = (node, text) => { if (node.textContent !== text) node.textContent = text; };
 showAirPathBudget = () => {
   const detail = running ? result.rfAirPaths?.[p.id] : null;
   const separation = distance();
   const hasInput = Number.isFinite(result.rfPinLevels.get(JSON.stringify([p.id, 'IN'])));
   const message = !(separation > 0 && Number.isFinite(separation)) ? 'TX and RX need distinct positions.'
     : !running ? `Start simulation for the link budget · ${fixed(separation, 2)} m`
     : !hasInput ? 'No carrier at RF IN.'
     : !detail ? 'No valid free-space estimate at this distance and carrier.' : '';
   status.hidden = !message;
   budget.hidden = !detail;
   write(status, message);
   if (!detail) return;
   write(values.distance, fixed(detail.distanceM, 2) + ' m');
   write(values.carrier, fixed(detail.frequencyHz / 1e6, 3) + ' MHz');
   write(values.input, fixed(detail.inputDbm, 1) + ' dBm');
   write(values.loss, fixed(detail.freeSpaceLossDb, 1) + ' dB');
   write(values.txGain, fixed(detail.txGainDbi, 1) + ' dBi');
   write(values.rxGain, fixed(detail.rxGainDbi, 1) + ' dBi');
   write(values.output, fixed(detail.outputDbm, 1) + ' dBm');
 };
 showAirPathBudget();
}
function endpoint([id,pin]){const p=part(id);return escapeHTML(p?componentLabel(p,state.parts,undefined,false):'?')+' <span class="pin">'+escapeHTML(pin)+'</span>'}
function renderPanel(){const panel=$('panel');if(tab==='wiredCircuit'){renderCircuitMeasurements(panel,state);return;}if(tab==='links'){panel.innerHTML='<table><thead><tr><th>Cable</th><th>From</th><th>To</th><th class="delcol"></th></tr></thead><tbody>'+state.wires.map((w,i)=>'<tr><td><i class="wirechip" style="background:'+(/^#[0-9a-f]{3,8}$/i.test(w.color)?w.color:'#80728e')+'"></i>'+(isRF(w)?'<button class="wireedit" data-editwire="'+i+'" title="Edit cable length and attenuation">RF cable</button>':isIQ(w)?'I/Q stream':isWiredPart(part(w.from[0])?.type)||isWiredPart(part(w.to[0])?.type)?'Circuit wire':w.from[1]==='GND'||w.to[1]==='GND'?'Ground':w.to[1]==='VCC'?'Power':catalog[part(w.from[0])?.type]?.analog?'Analog':'GPIO')+'</td><td>'+endpoint(w.from)+'</td><td>'+endpoint(w.to)+'</td><td><button class="delete" data-wire="'+i+'" aria-label="Remove connection">×</button></td></tr>').join('')+'</tbody></table>';return}
 const traces=signalRows();panel.innerHTML='<table><thead><tr><th>Signal</th><th>Value</th><th>History · 10 s</th></tr></thead><tbody>'+traces.map(([k,v,unit,key])=>'<tr><td>'+escapeHTML(k)+'</td><td>'+ (v==null?'—':unit==='GPIO'?(v?'HIGH':'LOW'):unit==='V'?v.toFixed(3)+' V':v.toFixed(1)+' dBm')+'</td><td>'+spark(history[key]||[])+'</td></tr>').join('')+'</tbody></table>'+result.warnings.map(w=>'<div class="empty">'+escapeHTML(w)+'</div>').join('')}
function signalRows() {
 const rows = [];
 for (const p of state.parts) {
   const label = componentLabel(p, state.parts);
   const push = (suffix, value, unit) => rows.push([
     suffix ? label + ' · ' + suffix : label, value, unit, JSON.stringify([p.id, unit, suffix]),
   ]);
   if (result.sensors[p.id]) {
     const sensor = result.sensors[p.id];
     const analog = catalog[p.type].analog;
     for (const [pin, sample] of Object.entries(sensor.outputs)) {
       push(pin, running && sensor.powered ? (analog ? sample.voltage : sample.level) : null, analog ? 'V' : 'GPIO');
     }
   }
   if (p.type === 'rfFilter' || p.type === 'rfAirPath') {
     const input = p.type === 'rfAirPath' ? result.rfPinLevels.get(JSON.stringify([p.id, 'IN'])) : result.filterInputs[p.id];
     push('IN', running ? input : null, 'RF');
     push('OUT', running ? result.levels[p.id] : null, 'RF');
   }
   if (['usrp','amp','splitter','antenna'].includes(p.type)) {
     push(({usrp:'TX', splitter:'per output'})[p.type], running ? result.levels[p.id] : null, 'RF');
   }
   if (p.type === 'usrp' && state.wires.some(w => w.to[0] === p.id && w.to[1] === 'RX')) {
     push('RX', running ? (result.received?.[p.id] ?? null) : null, 'RF');
   }
   for (const [k,v] of Object.entries(circuitOutputs()[p.id] || {})) {
     push(p.type === 'fpga' ? k : (p.type === 'esp32' ? 'GPIO' : 'D') + k, v, 'GPIO');
   }
 }
 return rows;
}
function spark(arr){const nums=arr.filter(v=>v!==null),lo=Math.min(0,...nums),hi=Math.max(1,...nums);let cmd='',gap=true;arr.forEach((v,i)=>{if(v==null){gap=true;return}cmd+=(gap?'M':'L')+(i*1.5)+' '+(17-(v-lo)/(hi-lo)*13)+' ';gap=false});return '<svg width="150" height="20" viewBox="0 0 150 20"><path d="M0 18h150" stroke="#e9e5f1"/><path d="'+cmd+'" stroke="#8256c8" stroke-width="1.8" fill="none"/></svg>'}
function stop(){running=false;clearInterval(timer);outputs={};liveInputs={};benchControls?.reset();$('status').innerHTML='<em></em>Ready';$('run').innerHTML='<i data-icon="play"></i><span>Start simulation</span>';$('footstatus').textContent='Simulation ready';icons();result=solve(effectiveState(),circuitOutputs());paint();renderPanel();updateBlinkGuide();updateControls()}
function tick(ms){clock+=ms;for(const p of boards())outputs[p.id]=machines[p.id].advance(ms,(pin,time,kind)=>readInput(effectiveState(),p.id,pin,kind,{floating:true}));result=solve(effectiveState(),circuitOutputs());for(const [,v,,key] of signalRows()){(history[key]??=[]).push(v);if(history[key].length>100)history[key].shift()}$('footstatus').textContent='Simulation time '+(clock/1000).toFixed(1)+' s';paint();if(tab==='signals')renderPanel();updateBlinkGuide();updateControls()}
function start(){unoControls.invalidate();try{machines={};for(const p of boards()){const code=sketchFor(p);try{machines[p.id]=compileSketch(code,{board:p.type})}catch(e){setView(true);$('board').value=p.id;showCode();throw e}}clock=0;outputs={};history={};running=true;tick(0);$('run').innerHTML='<i data-icon="stop"></i><span>Stop</span>';$('status').innerHTML='<em></em>Running';icons();setPanel('signals');lastTime=performance.now();timer=setInterval(()=>{const now=performance.now();try{tick(Math.round(now-lastTime));lastTime=now}catch(e){stop();$('codeinfo').textContent=e.message;setView(true)}},100)}catch(e){stop();$('codeinfo').textContent=e.message;setView(true)}}
function editCable(wire) {
  if (!wire || !state.wires.includes(wire) || !isRF(wire)) return;
  const modal = $('wireDialog');
  const model = rfCableModel(wire);
  $('lengthM').value = model?.lengthM ?? '';
  $('lossPerM').value = model?.lossPerM ?? '';
  $('removeCableModel').hidden = !model;
  $('removeCableModel').onclick = () => {
    delete wire.lengthM;
    delete wire.lossPerM;
    modal.close();
    refresh();
  };
  $('wireForm').onsubmit = event => {
    event.preventDefault();
    const lengthM = $('lengthM').valueAsNumber;
    const lossPerM = $('lossPerM').valueAsNumber;
    if (!Number.isFinite(lengthM * lossPerM)) {
      $('wireError').textContent = 'Enter a finite total cable loss.';
      return;
    }
    wire.lengthM = lengthM;
    wire.lossPerM = lossPerM;
    modal.close();
    refresh();
  };
  $('wireError').textContent = '';
  modal.showModal();
}
function defaultEsp(){return 'void setup() {\n  pinMode(2, OUTPUT);\n}\n\nvoid loop() {\n  digitalWrite(2, HIGH);\n  delay(500);\n  digitalWrite(2, LOW);\n  delay(500);\n}'}
function ensureBreadboard() {
  if (breadboardMount) return;
  const panel = $('breadboardPanel');
  const message = document.createElement('p');
  message.className = 'empty';
  message.setAttribute('role','status');
  message.textContent = 'Loading the breadboard experiment…';
  panel.replaceChildren(message);
  breadboardMount = import('./breadboard/view.mjs').then(({mountBreadboard}) => mountBreadboard(panel)).catch(() => {
    breadboardMount = undefined;
    message.textContent = 'Could not open the breadboard experiment.';
    const retry = document.createElement('button');
    retry.type = 'button';
    retry.id = 'retryBreadboard';
    retry.className = 'secondary retry-breadboard';
    retry.textContent = 'Try again';
    retry.addEventListener('click', ensureBreadboard);
    panel.replaceChildren(message, retry);
  });
}
function ensureRfLink() {
  if (rfLinkMount) return;
  const panel = $('rfLinkPanel');
  const message = document.createElement('p');
  message.className = 'empty';
  message.setAttribute('role','status');
  message.textContent = 'Loading RF Link…';
  panel.replaceChildren(message);
  rfLinkMount = import('./rf-link/view.mjs').then(({mountRfLink}) => mountRfLink(panel)).catch(() => {
    rfLinkMount = undefined;
    message.textContent = 'Could not open the RF Link experiment.';
    const retry = document.createElement('button');
    retry.type = 'button';
    retry.id = 'retryRfLink';
    retry.className = 'secondary retry-breadboard';
    retry.textContent = 'Try again';
    retry.addEventListener('click', ensureRfLink);
    panel.replaceChildren(message, retry);
  });
}
let suiteDomain = window.location.hash === '#rf' || window.location.hash === '#rf-link' ? 'rf' : 'electronics';
function updateSuiteNav() {
  $('studioNav').querySelector('[href="#lab"]').setAttribute('aria-current',suiteDomain==='electronics'?'page':'false');
  $('suiteRfNav')?.setAttribute('aria-current',suiteDomain==='rf'?'page':'false');
  document.body.dataset.suiteDomain=suiteDomain;
}
function setView(requested, { breadboardDemo = false } = {}) {
  const view = requested === true ? 'sketch' : requested === false ? 'workbench' : requested;
  activeView = view;
  if(view==='rf-link') suiteDomain='rf';
  updateSuiteNav();
  const standalone = view === 'breadboard' || view === 'rf-link';
  const isolated = view === 'fpga' || standalone;
  if (view !== 'workbench') iqProbe.hide();
  if (isolated && running) stop();
  $('workarea').hidden = view !== 'workbench';
  $('editor').hidden = view !== 'sketch';
  $('fpgaPanel').hidden = view !== 'fpga';
  const showDemo = view === 'breadboard' && (breadboardDemo || isBlink() || !state.parts.length);
  $('breadboardPanel').hidden = !showDemo;
  $('breadboardEmpty').hidden = view !== 'breadboard' || showDemo;
  $('rfLinkPanel').hidden = view !== 'rf-link';
  $('consoleDrawer').hidden = isolated;
  $('benchToolsDrawer').hidden = isolated;
  $('benchLiveInputs').parentElement.dataset.view = view;
  $('blankGuide').hidden = view !== 'workbench' || blankGuideDismissed || state.parts.length > 0;
  $('blinkGuide').hidden = view !== 'workbench' || !isBlink();
  $('libraryToggle').hidden = standalone;
  $('save').hidden = standalone;
  $('run').hidden = isolated;
  if (isolated) setLibrary(false);
  if (showDemo) ensureBreadboard();
  if (view === 'rf-link') {
    if (location.hash !== '#rf-link') window.history.replaceState(null, '', '#rf-link');
    ensureRfLink();
  } else if (location.hash === '#rf-link') {
    window.history.replaceState(null, '', location.pathname + location.search);
  }
  for (const [tabId, kind] of [['viewBench','workbench'], ['viewBreadboard','breadboard'], ['viewRfLink','rf-link'], ['viewCode','sketch'], ['viewFpga','fpga']]) {
    $(tabId).classList.toggle('current', view === kind);
    $(tabId).setAttribute('aria-pressed', String(view === kind));
  }
  if (view === 'fpga') fpgaPanel.activate();
  if (view === 'workbench') requestAnimationFrame(() => {
    paint();
    if (fitOnWorkbench) {
      scene.fit();
      fitOnWorkbench = false;
    }
  });
}
function setPanel(key){tab=key;$('panel').hidden=false;document.querySelectorAll('[data-panel]').forEach(b=>b.classList.toggle('current',b.dataset.panel===key));renderPanel()}
function setTool(key){tool=key;pending=null;$('workarea').dataset.tool=key;scene.setTool(key);document.querySelectorAll('[data-tool]').forEach(b=>b.classList.toggle('on',b.dataset.tool===key));inspector();if(key==='wire')note('Click the source pin, then the destination pin')}
fpgaPanel = mountFpgaPanel($('fpgaPanel'), {
  getState: () => state,
  loadExample: loadFirExample,
  update: refresh,
  onOutputs: showFpgaOutputs,
  openWorkbenchProbe: wire => {
    setView('workbench');
    selectMeasurement({kind:'wire', wire, fraction:.5});
  },
});
benchControls = mountBenchControls($('benchTools'), {
  onConnect: connect,
  liveInputsHost: $('benchLiveInputs'),
  onReading(pin, value) {
    const reading = $('benchSummaryReading');
    const label = pin ? `${pin} · ${value}` : 'No GPIO probe';
    if (reading.textContent !== label) reading.textContent = label;
  },
  onButton(id, value) {
    if (part(id)?.type !== 'button') return;
    liveInputs[id] = value ? 1 : 0;
    result = solve(effectiveState(), circuitOutputs());
    paint(); if (tab === 'signals') renderPanel(); updateControls();
  },
});
mountLibrary($('library'),add,()=>{
  setLibrary(false);
  $('libraryToggle').focus();
});
$('viewFpga').onclick = () => setView('fpga');
$('viewBreadboard').onclick = () => setView('breadboard');
$('openBreadboardDemo').onclick = () => setView('breadboard', { breadboardDemo: true });
$('viewRfLink').onclick = () => setView('rf-link');
$('suiteRfNav')?.addEventListener('click',e=>{e.preventDefault();suiteDomain='rf';window.history.replaceState(null,'','#rf');setView('workbench')});
$('tryBreadboard').onclick = () => setView('breadboard');
function setLibrary(open) {
  $('library').classList.toggle('open', open);
  $('libraryToggle').setAttribute('aria-expanded', String(open));
}
$('libraryToggle').onclick=()=>setLibrary(!$('library').classList.contains('open'));$('viewBench').onclick=()=>setView(false);$('viewCode').onclick=()=>setView(true);$('board').onchange=showCode;$('code').oninput=()=>{if(running)stop();scripts[$('board').value]=$('code').value;$('codeinfo').textContent='Sketch updated · Ready to run'};$('upload').onchange=async e=>{const f=e.target.files[0];if(!f||!$('board').value)return;$('code').value=await f.text();$('code').oninput();e.target.value=''};
$('save').onclick=()=>{
  try {
    // Flush the current edit before updating the legacy Lab fallback. Otherwise
    // an early Save can look like a different tab changed an empty workspace.
    if (!trackProject.save()) {
      $('footstatus').textContent='Save paused. Resolve the workspace notice or export this Lab.';
      return;
    }
    localStorage.setItem(storageKey,JSON.stringify(state));
    savedSignature=projectSignature();
    $('footstatus').textContent=state.rfReplay?.source==='external-sc16'
      ? 'Project saved in this browser. Reselect the original SC16 file when reopening.'
      : 'Project saved in this browser';
  } catch {
    $('footstatus').textContent='Could not save in this browser';
  }
};
$('run').onclick=()=>running?stop():start();$('help').onclick=()=>$('dialog').showModal();$('dismiss').onclick=()=>$('dialog').close();$('perspective').onchange=e=>scene.setView(e.target.value);$('plus').onclick=()=>scene.zoom(1.15);$('minus').onclick=()=>scene.zoom(1/1.15);$('fit').onclick=()=>scene.fit();$('fold').onclick=()=>{$('panel').hidden=!$('panel').hidden};document.querySelectorAll('[data-panel]').forEach(b=>b.onclick=()=>setPanel(b.dataset.panel));document.querySelectorAll('[data-tool]').forEach(b=>b.onclick=()=>setTool(b.dataset.tool));$('panel').onclick=e=>{const edit=e.target.closest('[data-editwire]');if(edit){editCable(state.wires[+edit.dataset.editwire]);return}const b=e.target.closest('[data-wire]');if(b){invalidate();state.wires.splice(+b.dataset.wire,1);refresh()}};document.addEventListener('keydown',e=>{if(e.ctrlKey||e.metaKey||e.altKey||e.target.matches('input,textarea,select')||document.querySelector('dialog[open]')||activeView==='fpga'||activeView==='breadboard'||activeView==='rf-link')return;const k={v:'select',w:'wire',o:'orbit'}[e.key];if(k)setTool(k);if(e.key==='Escape'){measurements.clear();setTool('select');select(null);if ($('library').classList.contains('open')) {setLibrary(false);$('libraryToggle').focus()}}});icons();refresh();scene.setView($('perspective').value);

$('loadBlinkExample').onclick = () => chooseProject(createBlinkExample);
$('loadButtonLedExample').onclick = () => chooseProject(createButtonLedExample);
$('loadFirExample').onclick = async () => { try { if (await loadFirExample()) { $('projectDialog').close(); setView('fpga'); } } catch (e) { $('projectFileStatus').textContent = e.message; } };
$('blankExamples').onclick = () => $('projectMenu').click();
$('dismissBlankGuide').onclick = () => { blankGuideDismissed = true; $('blankGuide').hidden = true; };
$('loadRfExample').onclick = () => chooseProject(rfProject);
// The offline compiler embeds literal asset URLs.
for (const [button, file] of [
  ['loadUnoFirmwareExample', new URL('./examples/uno-interrupt.fluxbench.json', import.meta.url)],
  ['loadSensorExample', new URL('./examples/sensor-lab.fluxbench.json', import.meta.url)],
  ['loadIqProbeExample', new URL('./examples/rf-spectrum-probe.fluxbench.json', import.meta.url)],
  ['loadAirPathExample', new URL('./examples/free-space-link.fluxbench.json', import.meta.url)],
]) {
  $(button).onclick = async () => {
    try {
      const response = await fetch(file);
      if (!response.ok) throw new Error('The bundled project could not be opened.');
      const project = parseProject(await response.text());
      if ($('projectDialog').open) chooseProject(() => project);
    } catch (error) {
      $('projectFileStatus').textContent = 'Could not load the example. ' + error.message;
    }
  };
}
$('newBlankProject').onclick = () => chooseProject(blankProject);
$('connectBlinkGround').onclick = () => {
  if (!isBlink() || connectionError(state, ['blink-uno','GND'], ['blink-led','K'])) return;
  setTool('wire'); pin('blink-uno','GND'); pin('blink-led','K'); setTool('select');
};
$('probeBlinkPin').onclick = () => {
  if (!isBlink()) return;
  blinkProbing = true; setView('workbench'); setPanel('signals'); $('consoleDrawer').open = true; updateBlinkGuide();
};

mountProjectFiles({
  getProject: () => state,
  hasUnsavedChanges: () => savedSignature !== projectSignature(),
  openProject(project) {
    replaceProject(project);
  },
});

if (window.location.hash === '#breadboard') setView('breadboard', { breadboardDemo: true });
if (window.location.hash === '#rf-link') setView('rf-link');
if (window.location.hash === '#rf') setView('workbench');
updateSuiteNav();

$('studioNav').querySelector('[href="#lab"]').onclick = e => {
  e.preventDefault();
  suiteDomain='electronics';
  if(location.hash==='#rf') window.history.replaceState(null,'',location.pathname+location.search);
  setView('workbench');
};
trackProject = mountHistory({
  snapshot:projectSignature,
  open(project){
    const baseline=savedSignature;
    replaceProject(project);
    savedSignature=baseline;
  },
  search(){setLibrary(true);$('library').querySelector('input').focus()},
  note
});
