import test from 'node:test';
import assert from 'node:assert/strict';
import {
  cascade,
  exportTouchstone,
  networkAt,
  networkResponse,
  sweepNetwork,
} from '../../dist/studio/network-core.mjs';

const file = (n, items, z = 50) => ({
  name: 'device.s' + n + 'p',
  type: 'file',
  data: '# GHz S RI R ' + z + '\n1 ' + items.flatMap((x) => (Array.isArray(x) ? x : [x, 0])).join(' '),
});
const split = file(3, [0, 0.5, 0.5, 0.5, 0, 0.5, 0.5, 0.5, 0]);
const at = (s, z0 = 50) => networkAt({ stages: [s], z0 })(1e9);
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-11, a + ' vs ' + b);
function check(actual, expected) {
  assert.equal(actual.length, expected.length);
  actual.flat().forEach((value, i) => near(value, expected.flat()[i]));
}
const through = [
  [0, 0],
  [1, 0],
  [1, 0],
  [0, 0],
];

test('Open, short and reactive loads alter the full two-port, preserving transmission direction', () => {
  for (const [spec, [r, x]] of [
    [{ kind: 'open' }, [1, 0]],
    [{ kind: 'short' }, [-1, 0]],
    [{ kind: 'load', resistance: 0, reactance: 50 }, [0, 1]],
    [{ kind: 'load', resistance: 100, reactance: 0 }, [1 / 3, 0]],
  ]) {
    const gamma = [r / 4, x / 4],
      transfer = [0.5 + r / 4, x / 4];
    check(at({ ...split, connections: [{ port: 3, ...spec }] }), [gamma, transfer, transfer, gamma]);
  }
  const circulator = file(3, [0, 0, 1, 1, 0, 0, 0, 1, 0]);
  check(at({ ...circulator, connections: [{ kind: 'short', port: 3 }] }), [
    [0, 0],
    [1, 0],
    [-1, 0],
    [0, 0],
  ]);
});

test('Internal reflections use the closed-loop denominator and partial pivoting', () => {
  const repeated = file(3, [0, 0, 0.5, 0, 0, 0.5, 0.5, 0.5, 0.5]);
  check(at({ ...repeated, connections: [{ port: 3, kind: 'open' }] }), Array(4).fill([0.5, 0]));
  const pivot = file(4, [0, 0, 1, 0, 0, 0, 0, 1, 1, 0, 1, 1, 0, 1, 1, 1]);
  // I - Sii = [0,-1;-1,0], so the elimination must swap rows.
  check(
    at({
      ...pivot,
      connections: [
        { port: 3, kind: 'open' },
        { port: 4, kind: 'open' },
      ],
    }),
    [
      [0, 0],
      [-1, 0],
      [-1, 0],
      [0, 0],
    ],
  );
  const singular = file(3, [0, 0, 0.5, 0, 0, 0.5, 0.5, 0.5, 1]);
  assert.throws(() => at({ ...singular, connections: [{ port: 3, kind: 'open' }] }), /Singular internal/);
});

test('Two bidirectional through paths form a four-port with ports 3 and 4 linked internally', () => {
  const crossing = file(4, [0, 0, 1, 0, 0, 0, 0, 1, 1, 0, 0, 0, 0, 1, 0, 0]);
  check(at(crossing), Array(4).fill([0, 0]));
  check(at({ ...crossing, connections: [{ port: 4, kind: 'link', target: 3 }] }), through);
});
test('Linking two measured networks reproduces a direct cascade at different reference impedances', () => {
  const a = file(
    2,
    [
      [0.1, -0.1],
      [0.6, 0.1],
      [0.7, 0],
      [-0.2, 0.1],
    ],
    50,
  );
  const b = file(
    2,
    [
      [0, 0.2],
      [0.6, -0.1],
      [0.5, 0.1],
      [0.1, 0],
    ],
    75,
  );
  const group = { ...a, devices: [b], output: 4, connections: [{ port: 2, kind: 'link', target: 3 }] };
  const expected = cascade(at(a, 60), at(b, 60));
  check(at(group, 60), expected);
  check(at({ ...group, input: 4, output: 1 }, 60), [...expected].reverse());
  const rows = sweepNetwork({ stages: [group], z0: 60, start: 1000, stop: 1000 });
  check(at({ type: 'file', name: 'reduced.s2p', data: exportTouchstone(rows, 60) }, 60), expected);
  check(networkResponse({ stages: [group], z0: 60 }, [1e9]), [expected[1]]);
});
test('An attached measured one-port load interpolates at the evaluation frequency', () => {
  const load = { name: 'reflect.s1p', data: '# GHz S RI R 50\n0.5 0 0\n1.5 0 1' };
  const grp = { ...split, devices: [load], connections: [{ port: 3, kind: 'link', target: 4 }] };
  check(at(grp), [
    [0, 0.125],
    [0.5, 0.125],
    [0.5, 0.125],
    [0, 0.125],
  ]);
  assert.throws(() => at({ ...grp, devices: [{ ...load, data: '2 1 0' }] }), /outside/);
});

test('Reject conflicting connections, malformed loads and out-of-budget groups', () => {
  for (const connections of [
    [{ port: 1, kind: 'short' }],
    [{ port: 2, kind: 'open' }],
    [{ port: 3, kind: 'link', target: 3 }],
    [{ port: 3, kind: 'link', target: 4 }],
    [
      { port: 3, kind: 'open' },
      { port: 3, kind: 'short' },
    ],
    [{ port: 3, kind: 'load', resistance: -1, reactance: 0 }],
    [{ port: 3, kind: 'load', resistance: 15, reactance: Infinity }],
    [{ port: 3, kind: 'unsupported' }],
    'bad',
  ])
    assert.throws(() => at({ ...split, connections }));
  assert.throws(() => at({ ...split, devices: Array(10).fill(split) }), /32 ports/);
  const large = { ...split, data: split.data + '\n!' + '-'.repeat(500000) };
  assert.throws(() => at({ ...large, devices: [large, large] }), /1.2 MB/);
  assert.throws(
    () =>
      at({
        ...split,
        devices: [file(1, [0])],
        connections: [
          { port: 3, kind: 'link', target: 4 },
          { port: 4, kind: 'open' },
        ],
      }),
    /each port once/,
  );
});

test('High-impedance loads converge to an open circuit even above the square overflow limit', () => {
  const high = { port: 3, kind: 'load', resistance: 1e240, reactance: -1e230 };
  check(at({ ...split, connections: [high] }), at({ ...split, connections: [{ port: 3, kind: 'open' }] }));
  const equal = { ...split, data: split.data.replace('R 50', 'R 1e308') };
  check(at({ ...equal, connections: [{ ...high, resistance: 1e308, reactance: 0 }] }, 1e308), at(split));
});

test('Stopband delay is finite for tiny nonzero transmission and rejects repeated frequency bins', () => {
  const stage = {
    type: 'file',
    name: 'tiny.s2p',
    data: '# GHz S RI R 50\n1 0 0 1e-180 0 0 0 0 0\n2 0 0 0 -1e-180 0 0 0 0',
  };
  const rows = sweepNetwork({ stages: [stage], start: 1000, stop: 2000, count: 2 });
  near(rows[0].delay, 0.25);
  assert.throws(() => sweepNetwork({ start: 1000, stop: 1000.0000000000001, count: 401 }), /coincide/);
});
