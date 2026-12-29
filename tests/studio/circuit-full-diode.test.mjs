import test from 'node:test';
import assert from 'node:assert/strict';
import { solve, normalize, deck, parseDeck } from '../../dist/studio/circuit-solver.mjs';
import { ngspice } from '../../scripts/circuit-ngspice.mjs';

// Simulation assumptions from the repository's A1 fixture, tests/python/test_diode.py.
const netlist = 'V1 in 0 5\nR1 in out 1k\nD1 out 0 1N4148\n.model 1N4148 D(IS=2.52n N=1.752 RS=0.568 CJO=3p M=.4 TT=4n BV=100 IBV=100u)';
test('Full diode round trips and cannot silently run with a reduced model', async () => {
  const parts = parseDeck(netlist);
  assert.deepEqual(parseDeck(deck(parts)), parts);
  assert.throws(() => solve(parts), /ngspice/);
  const p = parts[2];
  for (const [field, bad] of Object.entries({m:1.1, cjo:-1, tt:-1, bv:0, ibv:0, rs:-1, emission:0})) {
    assert.throws(() => normalize([{...p, [field]:bad}]));
    assert.throws(() => normalize([{...p, [field]:undefined}]));
  }
  for (const temperature_c of [-274, NaN, '27\n.end'])
    assert.equal((await ngspice({netlist, temperature_c})).ok, false);
});
