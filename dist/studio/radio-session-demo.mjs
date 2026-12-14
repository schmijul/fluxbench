/** Synthetic scheduling rehearsal. Never used by the local engine or release verifier. */
import { format, profile, schedule } from './radio-session-core.mjs';

export async function rehearsal(seed = 42) {
  if (!Number.isInteger(seed) || seed < 1 || seed > 0xffffffff)
    throw Error('Use an integer rehearsal seed between 1 and 4,294,967,295.');
  const devices = ['A', 'B'];
  const firstSlot = 100;
  const events = [];
  function attach(start) {
    for (const [i, ue] of devices.entries()) {
      [
        'sync',
        'sib1',
        'random-access',
        'rrc',
        'authentication',
        'security',
        'registered',
        'pdu-session',
      ].forEach((kind, j) => {
        const e = { ue, slot: start + 2 * j + i, kind };
        if (kind === 'pdu-session') Object.assign(e, { rnti: i + 1, ip: '10.0.0.' + (i + 2) });
        events.push(e);
      });
    }
  }
  function release(start) {
    for (const ue of devices) events.push({ ue, slot: start, kind: 'release' });
  }
  attach(0);
  release(firstSlot + 160000);
  events.push({ ue: 'X', kind: 'registration-rejected', slot: firstSlot + 160002 });
  attach(firstSlot + 160004);
  release(firstSlot + 160030);
  events.sort((a, b) => a.slot - b.slot);
  const grants = [],
    payloads = [];
  const impairment = { start: 20002, end: 20004 };
  let state = seed;
  function next() {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return state;
  }
  const hash = async (b) =>
    Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', b)), (v) =>
      v.toString(16).padStart(2, '0'),
    ).join('');
  for (const p of schedule()) {
    const data = { A: [], B: [] };
    for (let n = 0; n < 100; n++) {
      const slot = p.start + 200 * n + (p.direction === 'UL' ? 2 : 0);
      const split = 40 + (next() % 27);
      for (const ue of p.active) {
        const index = devices.indexOf(ue),
          rnti = index + 1;
        const count = p.active.length === 1 ? 106 : index ? 106 - split : split;
        const bytes = count * 24,
          mcs = 14 + (next() % 6);
        const ack = !(slot === impairment.start && ue === 'A');
        grants.push([
          slot + firstSlot,
          rnti,
          p.direction,
          index ? 106 - count : 0,
          count,
          mcs,
          n % 16,
          0,
          bytes,
          ack,
        ]);
        if (!ack)
          grants.push([slot + firstSlot + 20, rnti, p.direction, 0, count, mcs, n % 16, 1, bytes, true]);
        const payload = new Uint8Array(bytes - 48);
        for (let i = 0; i < payload.length; i++) payload[i] = next() >>> 24;
        data[ue].push(payload);
      }
    }
    for (const ue of p.active) {
      const tx = await new Blob(data[ue]).arrayBuffer();
      const rx = tx.slice(0);
      payloads.push({
        period: p.index,
        ue,
        direction: p.direction,
        txBytes: tx.byteLength,
        rxBytes: rx.byteLength,
        txSha256: await hash(tx),
        rxSha256: await hash(rx),
      });
    }
  }
  grants.sort((a, b) => a[0] - b[0]);
  return {
    format,
    profile,
    source: 'fixture',
    runId: 'rehearsal-' + seed,
    firstSlot,
    cleanStart: true,
    cleanStop: true,
    events,
    grants,
    payloads,
    impairment,
  };
}
