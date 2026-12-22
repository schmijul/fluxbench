import {runScenario,stepUs} from './model.mjs';
import {drawScene} from './view.mjs';
import {mountSuite} from '../suite/shell.mjs';
import {createWebGLView} from './webgl-view.mjs';
import {partNames,inspectPart} from './part-inspector.mjs';
const $ = id => document.getElementById(id);
let run, isReplay = false, playing = false, started, animation = 0, adc = [];
let spatialView,selectedPart='robot';
for(const [id,title] of Object.entries(partNames)) {const option=document.createElement('option');option.value=id;option.textContent=title;$('partPicker').append(option)}
function showSelection(id){selectedPart=id;$('partPicker').value=id;if(run)renderInspector(run.frames[Number($('seek').value)])}
try { spatialView=createWebGLView($('scene'),{onSelect:showSelection}); $('renderMode').textContent='3D · WebGL'; }
catch { const old=$('scene'),replacement=old.cloneNode(false);old.replaceWith(replacement);replacement.dataset.renderer='fallback';$('renderMode').textContent='2D projected fallback'; $('resetCamera').disabled=true; $('renderStyle').disabled=true; $('assemblyDrawing').disabled=true; $('sceneNote').textContent='Projected fallback · no orbit controls. The behavioral simulation and trace export still work.'; }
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
  const {title,rows,note}=inspectPart(selectedPart,frame,{fault:run.fault??$('fault').value,replay:isReplay});
  $('partTitle').textContent=title;$('partNote').textContent=note;$('partNote').hidden=!note;
  $('telemetry').replaceChildren(...rows.map(([label,value])=>{const row=document.createElement('div'),name=document.createElement('span'),reading=document.createElement('strong');name.textContent=label;reading.textContent=value;row.append(name,reading);return row}));
}
function render(index) {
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
$('seek').addEventListener('input', () => {stop(); render(Number($('seek').value));});
$('play').addEventListener('click', () => {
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

$('assemblyDrawing').addEventListener('click',()=>{
  if(!spatialView)return;
  try{const {dataUrl}=spatialView.drawing();$('drawingImage').src=dataUrl;$('drawingSave').href=dataUrl;$('drawingStatus').textContent='';$('drawingDialog').showModal();}
  catch(error){$('drawingStatus').textContent='Drawing unavailable: '+error.message;}
});
$('drawingClose').addEventListener('click',()=>$('drawingDialog').close());
