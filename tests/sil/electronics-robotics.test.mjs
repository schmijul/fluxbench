import test from 'node:test';
import assert from 'node:assert/strict';
import { cp, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { compileUno } from '../../native/sil/toolchain.mjs';
import { parseIntelHex } from '../../native/sil/intel-hex.mjs';
import { comparePwmRc } from '../../experiments/electronics-robotics/pwm-rc.mjs';
import { simulateUnoRobot } from '../../experiments/electronics-robotics/uno-robot.mjs';

const cwd = fileURLToPath(new URL('../../', import.meta.url));
const skip = process.env.FLUXBENCH_RUN_SIL_INTEGRATION !== '1' ? 'Enable pinned Uno toolchain tests' : false;
const fixture = fileURLToPath(new URL('../../experiments/electronics-robotics/', import.meta.url));

async function compile(t, sketchPath) {
  const outDir = await mkdtemp(path.join(tmpdir(), 'fluxbench-integrated-'));
  t.after(() => rm(outDir, { recursive: true, force: true }));
  const manifest = JSON.parse(await readFile(path.join(cwd, 'native/sil/tools-manifest.json'), 'utf8'));
  const sketch = path.join(outDir, path.basename(sketchPath));
  await cp(sketchPath, sketch, {recursive:true});
  // Parallel native tests also compile the PWM example. Separate sketch and
  // cache paths keep Arduino's generated artifacts isolated in this worker.
  const oldCache = process.env.XDG_CACHE_HOME;
  process.env.XDG_CACHE_HOME = path.join(outDir, 'cache');
  try {
    const { hex } = await compileUno({
      command: process.env.FLUXBENCH_ARDUINO_CLI || 'arduino-cli',
      sketchPath: sketch, outDir: path.join(outDir, 'hex'), manifest, cwd,
    });
    return parseIntelHex(hex);
  } finally {
    if (oldCache === undefined) delete process.env.XDG_CACHE_HOME;
    else process.env.XDG_CACHE_HOME = oldCache;
  }
}

test('real Uno ADC observes the circuit change in a portable Workbench project', {skip}, async t => {
  const image = await compile(t, path.join(cwd, 'examples/firmware/pwm-rc-adc'));
  const project = JSON.parse(await readFile(path.join(fixture, 'pwm-rc.fluxbench.json'), 'utf8'));
  const result = comparePwmRc(image, project);
  assert.deepEqual(result.checks, {
    actualPwm: true, pwmUnchanged: true, connectedNonzero: true, groundedZero: true, quantization: true,
  });
});

test('compiled Uno closes the 3D tabletop sensor, motor and pose loop', {skip}, async t => {
  const image = await compile(t, path.join(fixture, 'UnoLineFollower'));
  const normal = simulateUnoRobot(image);
  const loaded = simulateUnoRobot(image, {payload:"heavy"});
  assert.ok(loaded.frames[20].x < normal.frames[20].x);
  const weak = simulateUnoRobot(image, {fault:'weak-battery'});
  const open = simulateUnoRobot(image, {fault:'left-sensor-open'});
  const last = r => r.frames.at(-1);
  const minV = r => Math.min(...r.frames.map(f => f.voltage));
  assert.ok(last(normal).x > 0 && Math.abs(last(normal).y) < .012);
  assert.ok(minV(normal) - minV(weak) > 1 && last(normal).x - last(weak).x > .08);
  assert.ok(open.frames.every(f => f.leftSensor === 0) && Math.abs(last(open).y - last(normal).y) > .03);
  for (const {firmwareTrace} of [normal, weak, open]) {
    assert.ok(['A0','A1'].every(p => firmwareTrace.some(r => r.source === p && r.quantity === 'adc')));
    assert.ok(['D5','D6'].every(p => firmwareTrace.some(r => r.source === p && r.quantity === 'logic' && r.value === 1)));
  }
});
