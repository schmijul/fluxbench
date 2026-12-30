import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, writeFile, rm, symlink, readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {compileUno} from '../../native/sil/toolchain.mjs';
import {UnoEmulator} from '../../native/sil/avr-emulator.mjs';
import {parseIntelHex} from '../../native/sil/intel-hex.mjs';

const manifest = JSON.parse(await readFile(new URL('../../native/sil/tools-manifest.json', import.meta.url)));
const integration = process.env.FLUXBENCH_RUN_SIL_INTEGRATION === '1';

test('independent AVR pulse width, isolated sketch inputs and compiler output', {
  skip: !integration && 'Requires the pinned Uno toolchain'
}, async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'flux-pulse-'));
  t.after(() => rm(root, {recursive:true, force:true}));
  const sketchPath = path.join(root, 'Clock');
  const src = path.join(sketchPath, 'Clock.ino');
  const outDir = path.join(root, 'out');
  const secret = path.join(root, 'sibling.h');
  await mkdir(sketchPath);
  await writeFile(secret, '#define SIBLING 1\n');
  // SBI, eight NOPs and CBI. Consecutive port writes are 8+2 cycles apart
  // on the ATmega328P, or 625 ns simulated at 16 MHz, with interrupts off.
  await writeFile(src, `void setup() {
    cli();
    DDRB |= _BV(PB5);
    asm volatile("sbi 5, 5\\n\\t.rept 8\\n\\tnop\\n\\t.endr\\n\\tcbi 5, 5");
  }
  void loop() {}`);
  const compile = () => compileUno({sketchPath, outDir, manifest});
  const result = await compile();
  assert.equal(await readFile(result.hexPath, 'utf8'), result.hex);
  const edges = [];
  const board = new UnoEmulator(parseIntelHex(result.hex), e => {
    if (e.port === 'B' && e.bit === 5) edges.push(e.cycles);
  });
  board.advanceUs(1000);
  assert.ok(edges.length >= 2);
  assert.equal(edges.at(-1) - edges.at(-2), 10);

  await writeFile(src, `#include "${secret}"\nvoid setup(){} void loop(){}\n`);
  await assert.rejects(compile(), e => e.code === 'COMPILE_FAILED' && /sibling.h.*No such file/.test(e.message));
  await symlink(secret, path.join(sketchPath, 'bad.h'));
  await assert.rejects(compile(), /symbolic link/i);
});

async function build(t, source) {
  const root = await mkdtemp(path.join(tmpdir(), 'flux-peripheral-'));
  t.after(() => rm(root, {recursive:true, force:true}));
  const sketchPath = path.join(root, 'Peripheral.ino');
  await writeFile(sketchPath, source);
  return parseIntelHex((await compileUno({sketchPath, outDir:path.join(root, 'out'), manifest})).hex);
}

test('open INPUT_PULLUP reads HIGH, an external LOW takes precedence', {skip:!integration}, async t => {
  const image = await build(t, `
    void setup() {
      pinMode(4, INPUT_PULLUP);
      pinMode(13, OUTPUT);
      digitalWrite(13, digitalRead(4));
    }
    void loop() {}`);
  for (const [drive, expected] of [[undefined, 1], [false, 0], [true, 1]]) {
    const board = new UnoEmulator(image);
    if (drive !== undefined) board.setInput('D4', drive);
    board.advanceUs(1000);
    assert.equal(board.pinValue('D13'), expected);
  }
});

for (const [name, code] of [
  ['Serial', 'Serial.begin(9600); Serial.println(1);'],
  ['Wire', 'Wire.begin();'],
  ['SPI', 'SPI.begin();'],
]) {
  test('unsupported ' + name + ' fails at peripheral enable', {skip:!integration}, async t => {
    const include = name === 'Serial' ? '' : '#include <' + name + '.h>';
    const image = await build(t, include + '\nvoid setup(){' + code + '}\nvoid loop(){}');
    assert.throws(() => new UnoEmulator(image).advanceUs(2000),
      e => e.code === 'UNSUPPORTED_PERIPHERAL' && e.message.includes(name));
  });
}
