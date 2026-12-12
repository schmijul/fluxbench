import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { wlanTx, wlanRx, rates, fcs, signalBits, convolution } from '../../dist/studio/radio-wlan.mjs';
import { bch, pbch, dmrs, pss, sss, nrTx, nrRx } from '../../dist/studio/radio-nr.mjs';
import { runFrame } from '../../dist/studio/radio-core.mjs';
import { channel } from '../../dist/studio/radio-dsp.mjs';
import { encodeCapture, readCapture } from '../../dist/studio/stream-files.mjs';

const encode = (text) => new TextEncoder().encode(text);
const near = (x, y, tolerance) =>
  assert.ok(Math.abs(x - y) < tolerance, `${x} expected within ${tolerance} of ${y}`);

test('802.11a CRC, RATE bits, punctured impulse and 20 MHz training field', () => {
  assert.equal(fcs(encode('123456789')), 0xcbf43926);
  // 36 Mb/s and 100 PSDU octets as in IEEE 802.11a Annex G
  assert.equal(signalBits(36, 100).join(''), '101100010011000000000000');
  assert.equal(convolution([1, 0, 0, 0, 0, 0, 0]).join(''), '11100011110111');
  assert.equal(convolution([1, 0, 0, 0, 0, 0, 0], [1, 1, 1, 0, 0, 1]).join(''), '1110111111');
  const { samples, symbols, sampleRate } = wlanTx({ rate: 36, payload: new Uint8Array(96) });
  assert.equal(sampleRate, 20e6);
  assert.equal(symbols, 6);
  assert.equal(samples.length, 2 * (400 + 6 * 80));
  for (const [i, v] of [0.046, 0.046, -0.1324, 0.0023, -0.0135, -0.0785, 0.1428, -0.0127].entries())
    near(samples[i], v, 0.00006);
  assert.deepEqual(samples.slice(0, 32), samples.slice(288, 320));
  assert.deepEqual(samples.slice(384, 512), samples.slice(512, 640));
  near(samples[384], 0.15625, 1e-6);
});

test('All eight WLAN rates recover payload, scrambler, timing and CFO with channel distortion', () => {
  const payload = Uint8Array.from({ length: 302 }, (_, i) => (i * 31 + 1) % 256);
  for (const rate of rates) {
    const tx = wlanTx({ rate, payload, seed: 35 });
    const iq = channel(tx, { delay: 128, offset: -234500, snr: 35, echo: true });
    const record = new Float32Array(iq.length + 2048);
    record.set(iq);
    const m = wlanRx(record);
    assert.equal(m.start, 128);
    assert.equal(m.seed, 35);
    assert.equal(m.rate, rate);
    assert.equal(m.valid, true);
    assert.equal(m.symbols, tx.symbols);
    assert.equal(m.length, payload.length + 4);
    assert.deepEqual(m.payload, payload);
    near(m.offset, -234500, 1000);
    assert.ok(m.evm < 5);
  }
});
test('Bad WLAN frames never yield a successful FCS', () => {
  const { samples } = wlanTx({ rate: 54, payload: encode('Wireless receiver test') });
  assert.throws(() => wlanRx(samples.slice(0, -2)), /Incomplete WLAN/);
  const corrupted = samples.slice();
  corrupted.fill(0, 800);
  const m = wlanRx(corrupted);
  assert.equal(m.valid, false);
  assert.throws(() => wlanRx(new Float32Array(2000)), /training/);
  assert.throws(() => wlanTx({ payload: new Uint8Array(4092) }), /length/);
});

// Digests for py3gpp 0.6.0 with a 24-bit BCH transport block carrying only
// the six high SFN bits, followed by hrf=0, Lmax=8, k_SSB=0. One byte per bit.
// QPSK is serialized as (I<0,Q<0) and BPSK as (I<0).
const digest = (bits) => createHash('sha256').update(Uint8Array.from(bits)).digest('hex');
const signs = (symbols) => digest(symbols.flat().map((x) => x < 0));
test('5G NR synchronization, coding and modulation agree with independent py3gpp vectors', () => {
  for (const [pci, sfn, index, expected] of [
    [
      0,
      0,
      0,
      [
        '6afcb3c9f36d34edfa518b03c40d6189271255341a632f3506c79fec1ef13d92',
        'e1b3e90ed0f496fb90e07a66bc56dd69adc0db4278c1d28bf53a00fd0e708aba',
        'ebbe0e54665a802bc61986f12c785ccaa8b05e3d1952a0f8b04bce6680006fa0',
        'ae5864df6c5bbb9626d3cb93e2f4fbdb73dec93b06c632c61c303eb160441ced',
        '50140a6ed65ee19c2c7ce3ade609c74771b8a612c2cead9018fd6ce7d3f91ec3',
      ],
    ],
    [
      321,
      427,
      2,
      [
        '3adfc5cb8a6c53674415015878d9df97d7b0e0be45dc7fe162d52ed3a9d3045c',
        'c2b315cbe5bba1b371b0bb2c1ea5a3c6ae6f188275633c1410abdf506f500ef7',
        '570875bf5d9b3d894d690f53c304941b143c49d32089725fd6a307c1be987dea',
        'ae5864df6c5bbb9626d3cb93e2f4fbdb73dec93b06c632c61c303eb160441ced',
        'b6567393834db3adad3ce42de7154eeeee79202143f066b8d78324bfb88f6e54',
      ],
    ],
    [
      1007,
      1023,
      7,
      [
        '76d94eaf61ead0d4639df3ec394fda2f0e075655e6b1c2f7f765b694e7f4617d',
        '37cd8fef53784d8f40d2f2b2e1ba85cb41df1d9a1187b7076e6a81ae9bcdb1ab',
        '72d03481d7f6a2469ce35b11f2388184f26989735ab40199c7306d59e2d09ff6',
        'bf9d5abf808fc5afe96476736d316f82da672ae1792345e2db8e0364ea6c4747',
        '6481fb88c252047d6ab7b5b7c878360348145d12e6a29c0f23e3f8ac0c85a631',
      ],
    ],
  ]) {
    assert.deepEqual(
      [
        digest(bch(pci, sfn)),
        signs(pbch(pci, index, sfn)),
        signs(dmrs(pci, index)),
        signs(pss(pci)),
        signs(sss(pci)),
      ],
      expected,
    );
  }
});

test('NR blind PCI and SSB search covers all DM-RS hypotheses and SFN extremes', () => {
  const ids = [0, 1, 2, 178, 327, 503, 722, 1007];
  for (const [index, pci] of ids.entries()) {
    const sfn = 1023 - 13 * index,
      secondHalf = index % 2 === 0;
    const wave = nrTx({ pci, index, sfn, secondHalf });
    assert.equal(wave.sampleRate, 3840000);
    assert.equal(wave.samples.length, 2 * 4 * 274);
    const m = nrRx(channel(wave, { delay: 321, offset: 2500, snr: 20, echo: true }));
    assert.equal(m.start, 321);
    assert.equal(m.valid, true);
    assert.equal(m.pci, pci);
    assert.equal(m.index, index);
    assert.equal(m.sfn, sfn);
    assert.equal(m.secondHalf, secondHalf);
    assert.equal(m.mib, (sfn >> 4) << 17);
    near(m.offset, 2500, 200);
    assert.ok(m.evm < 20);
    assert.equal(m.constellation.length, 432);
  }
});

test('Absent and invalid NR frames do not pass CRC', () => {
  assert.throws(() => nrRx(new Float32Array(2192)), /primary synchronization/);
  const { samples } = nrTx();
  samples.fill(0, 548);
  assert.throws(() => nrRx(samples), /secondary synchronization/);
  assert.throws(() => nrTx({ pci: 1008 }), /PCI/);
  assert.throws(() => nrTx({ index: -1 }), /index/);
  assert.throws(() => nrTx({ sfn: 1024 }), /frame/);
});

test('External IQ bypasses transmit settings and checks sample rate', async () => {
  for (const mode of ['nr', 'wlan']) {
    const { rx, sampleRate } = runFrame({ mode });
    const capture = await readCapture([new File([encodeCapture(rx)], 'test.cf32')]);
    const result = runFrame({ mode, rate: 9, pci: 1007, snr: -5 }, capture);
    assert.equal(result.tx, null);
    assert.equal(result.measurement.valid, true);
    if (mode === 'nr') assert.equal(result.measurement.pci, 321);
    else assert.equal(result.measurement.rate, 24);
    assert.throws(() => runFrame({ mode }, { ...capture, sampleRate: sampleRate * 2 }), /MS\/s/);
  }
});
