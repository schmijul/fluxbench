import test from 'node:test';
import assert from 'node:assert/strict';
import {
  sweepNetwork,
  networkAt,
  measure,
  matchInput,
  defaults,
  networkResponse,
  networkCenter,
  parseTouchstone,
  exportTouchstone,
} from '../../dist/studio/network-core.mjs';

const close = (a, b, tol = 1e-10) => assert.ok(Math.abs(a - b) < tol, `${a} vs ${b}`);
const compare = (s, t) => s.flat().forEach((a, i) => close(a, t.flat()[i]));
const file = (n, data, props = {}) => ({ type: 'file', name: 'test.s' + n + 'p', data, ...props });

test('scikit-rf 2.3.0 reference for 42 mm 60 Ω lossy line, series L, shunt C, series L', () => {
  // DefinedGammaZ0(f,z0_port=50,z0=60,gamma=.7*log(10)/20+1j*2*pi*f.f/299792458/.72)
  // line(.042,'m') ** inductor(3.3e-9) ** shunt_capacitor(1.28e-12) ** inductor(3.3e-9)
  const rows = sweepNetwork();
  compare(
    rows[0].s,
    [
      0.08768086783589, -0.14819849036822, -0.55331231989784, -0.81077005122039, -0.55331231989784,
      -0.81077005122039, 0.17068379589135, -0.02666604913214,
    ],
  );
  compare(
    rows[200].s,
    [
      0.01869853540294, -0.02192219500177, -0.14622327275991, 0.9853779232832, -0.14622327275991,
      0.9853779232832, 0.01041873039143, 0.02622936690252,
    ],
  );
  compare(
    rows[400].s,
    [
      0.64408818560278, -0.37463405610477, 0.41070780283159, -0.51674379674594, 0.41070780283159,
      -0.51674379674594, -0.22138533917942, 0.71573372569791,
    ],
  );
  compare(networkResponse({}, [networkCenter(), 3.7e9]), [rows[200].s[1], rows[400].s[1]]);
  const roundtrip = networkAt({ stages: [file(2, exportTouchstone(rows))] });
  for (const row of rows) compare(roundtrip(row.hz), row.s);
});

test('Touchstone dB, MA, RI, reversal, impedance adaptation and no extrapolation', () => {
  const text = '! GHz\n# GHz S DB R 50\n1 -20 180 -6 90 ! split\n-15 0 -12 0\n2 -20 0 -6 90 -15 0 -12 0';
  const at = networkAt({ stages: [file(2, text)] });
  const m = at(1.5e9);
  compare(m, [
    [0, 0],
    [0, 10 ** (-6 / 20)],
    [10 ** (-15 / 20), 0],
    [10 ** (-12 / 20), 0],
  ]);
  compare(networkAt({ stages: [file(2, text, { input: 2, output: 1 })] })(1.5e9), [m[3], m[2], m[1], m[0]]);
  assert.throws(() => at(2.1e9), /outside/);
  const load = file(1, '# MHz S MA R 75\n100 0 0');
  const r = networkAt({ stages: [load] })(1e8);
  compare(r, [[0.2, 0]]);
  close(measure(r).vswr, 1.5);
  close(measure(r).z[0], 75);
  assert.throws(() => networkResponse({ stages: [load] }, [1e8]), /two-port/);
  assert.throws(() => networkAt({ stages: [load, ...defaults.stages] })(1e8), /must be last/);
});

test('n-port data uses row order, unused ports matched', () => {
  const n = file(3, '# kHz S RI R 50\n1 1 0 2 0 3 0\n4 0 5 0 6 0\n7 0 8 0 9 0', { input: 1, output: 3 });
  compare(networkAt({ stages: [n] })(1000), [
    [1, 0],
    [7, 0],
    [3, 0],
    [9, 0],
  ]);
});

test('asymmetric de-embedding, zero transmission, marker L match', () => {
  const fixture = file(2, '# GHz S RI R 50\n1 .2 .1 .8 0 .7 .1 .3 .1');
  const through = networkAt({ stages: [fixture, { ...fixture, inverse: true }] })(1e9);
  compare(through, [
    [0, 0],
    [1, 0],
    [1, 0],
    [0, 0],
  ]);
  const stop = file(2, '1 1 0 0 0 0 0 1 0');
  const row = sweepNetwork({ stages: [stop], start: 1000, stop: 1000 })[0];
  assert.equal(row.delay, null);
  assert.equal(row.il, Infinity);
  assert.throws(() => networkAt({ stages: [{ ...stop, inverse: true }] })(1e9), /de-embed/);
  for (const resistance of [10, 100, 50]) {
    const stages = [
      { type: 'R', value: resistance, shunt: resistance === 10 },
      { type: 'L', value: 4 },
    ];
    const hz = 1e9;
    const match = matchInput({ ...measure(networkAt({ stages })(hz)), hz });
    close(Math.hypot(...networkAt({ stages: [...match, ...stages] })(hz)[0]), 0);
  }
});

test('matched line group delay and parser rejections', () => {
  const stages = [{ type: 'line', value: 299.792458, ohms: 50, velocity: 1, loss: 0 }];
  for (const row of sweepNetwork({ stages })) close(row.delay, 1);
  for (const text of ['# GHz Y MA\n1 0 0', 'NaN 0 0', '1 0', '1 0 0 1 0 0', '[Version] 2.0', '1 -1 0']) {
    assert.throws(() => parseTouchstone('x.s1p', text));
  }
  for (const invalid of [
    { count: 1e10 },
    { stages: [null] },
    { start: -1 },
    { z0: 'bad' },
    { stages: [{ type: 'foo' }] },
  ])
    assert.throws(() => sweepNetwork(invalid));
});

test('Touchstone 2.0 full matrix ordering, declared size and common reference', () => {
  const text = `[Version] 2.0
# MHz S RI R 75
[Number of Ports] 2
[Two-Port Data Order] 12_21
[Number of Frequencies] 1
[Reference] 50 50
[Matrix Format] Full
[Network Data]
2450 0 0 0.3 0.2
0.4 0.8 0 0
[End]`;
  compare(networkAt({ stages: [file(2, text)] })(2450e6), [
    [0, 0],
    [0.4, 0.8],
    [0.3, 0.2],
    [0, 0],
  ]);
  for (const [a, b] of [
    ['12_21', 'bad'],
    ['50 50', '50 75'],
    ['Full', 'Upper'],
    ['Frequencies] 1', 'Frequencies] 3'],
    ['[End]', ''],
  ])
    assert.throws(() => parseTouchstone('foo.s2p', text.replace(a, b)));
});
