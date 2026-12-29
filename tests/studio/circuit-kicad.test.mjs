import test from 'node:test';
import assert from 'node:assert/strict';
import { connections, exportXML } from '../../dist/studio/circuit-kicad.mjs';

test('full diode XML keeps every parameter including zero values', () => {
  const part = { id: 'D1', a: 'in', b: '0', model: 'fb-d-full-1', value: 2e-9,
    emission: 1.8, rs: 0, cjo: 4e-12, m: 0, tt: 5e-9, bv: 100, ibv: 1e-4 };
  const xml = exportXML([part]);
  for (const key of ['cjo', 'm', 'tt', 'bv', 'ibv'])
    assert.ok(xml.includes('name="Fluxbench.' + key.toUpperCase() + '">' + part[key] + '</field>'));
  const [p] = connections([{ ...part, ref: part.id, order: 'ba' }], [
    { name: 'in', pins: [{ ref: 'D1', pin: '2' }] },
    { name: 'GND', pins: [{ ref: 'D1', pin: '1' }] },
  ]);
  for (const [k,v] of Object.entries(part)) assert.equal(p[k], v);
});
