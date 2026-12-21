import {runScenario} from './model.mjs';
import {drawScene} from './view.mjs';
const $ = id => document.getElementById(id);
let run, playing = false, started, animation = 0;
function render(index) {
  const frame = run.frames[index];
  $('seek').value = index;
  drawScene($('scene'), frame, {fault:$('fault').value});
  $('readout').textContent = [
    `${(frame.timeUs/1e6).toFixed(2)} s · Supply ${frame.voltage.toFixed(2)} V · lateral offset ${(frame.y*100).toFixed(1)} cm`,
    `Left / right: ${frame.leftCurrent.toFixed(2)} / ${frame.rightCurrent.toFixed(2)} A · ${frame.leftTicks} / ${frame.rightTicks} encoder ticks`,
    `Sensors: ${frame.leftSensor.toFixed(2)} / ${frame.rightSensor.toFixed(2)} · Duties: ${frame.leftDuty.toFixed(2)} / ${frame.rightDuty.toFixed(2)}`,
  ].join('\n');
}
function stop() { cancelAnimationFrame(animation); playing = false; $('play').textContent = 'Play'; }
const settings = () => Object.fromEntries(['fault','surface','payload'].map(id => [id,$(id).value]));
function reset() { stop(); run = runScenario(settings()); render(0); }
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
  const file = new Blob([JSON.stringify({...settings(),...run})],{type:'application/json'});
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url; a.download = 'fluxbench-robotics-trace.json'; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});
new ResizeObserver(() => render(Number($('seek').value))).observe($('scene'));
reset();
