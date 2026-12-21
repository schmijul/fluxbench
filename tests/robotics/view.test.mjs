import test from 'node:test';
import assert from 'node:assert/strict';
import {drawScene} from '../../dist/robotics/view.mjs';

function sensorFaces(fault) {
  const faces = [];
  const ctx = {
    beginPath() {}, closePath() {}, fillRect() {}, lineTo() {}, moveTo() {},
    setTransform() {}, stroke() {},
    fill() {
      if (['#ff8b67', '#f7e391'].includes(this.fillStyle)) faces.push(this.fillStyle);
    },
  };
  const canvas = {clientWidth:640,clientHeight:360,getContext:() => ctx};
  drawScene(canvas, {x:0,y:0,heading:0}, {fault});
  return faces;
}
test('only the disconnected left sensor is marked as a fault', () => {
  for (const fault of ['none','weak-battery']) assert.deepEqual(sensorFaces(fault), ['#f7e391','#f7e391']);
  const disconnected = sensorFaces('left-sensor-open');
  assert.equal(disconnected.length, 2);
  assert.equal(disconnected.filter(color => color === '#ff8b67').length, 1);
});
