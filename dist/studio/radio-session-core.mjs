/** Shared checks for one cold start. A file can prove consistency, never the source of a run. */
export const profile = 'n78-40MHz-30kHz-106PRB-TDD-1L';
export const format = 'fluxbench.sa.v1';
export const slotRate = 2000;
const interval = 10 * slotRate;
const devices = ['A', 'B'];
const patterns = ['A', 'AB', 'B', ''];
const stages = [
  'sync',
  'sib1',
  'random-access',
  'rrc',
  'authentication',
  'security',
  'registered',
  'pdu-session',
];
const directions = ['UL', 'DL'];
const valid = (condition, message) => {
  if (!condition) throw Error(message);
};
const inRange = (x, a, b) => Number.isSafeInteger(x) && x >= a && x <= b;
const digest = (x) => typeof x === 'string' && /^[a-f0-9]{64}$/.test(x);
function validIP(ip) {
  return (
    typeof ip === 'string' &&
    ip.split('.').length === 4 &&
    ip.split('.').every((octet) => /^(0|[1-9][0-9]{0,2})$/.test(octet) && +octet <= 255) &&
    /^(10\.|172\.(1[6-9]|2[0-9]|3[01])\.|192\.168\.|12\.1\.1\.)/.test(ip)
  );
}
export function schedule() {
  return directions
    .flatMap((direction) => patterns.map((active) => ({ direction, active })))
    .map((period, index) => ({ ...period, index, start: index * interval, end: (index + 1) * interval }));
}

function connections(trace) {
  const events = trace.events;
  valid(Array.isArray(events) && events.length <= 256, 'Expected a bounded session event log.');
  let last = -1;
  for (const e of events) {
    valid(
      e &&
        [...devices, 'X'].includes(e.ue) &&
        typeof e.kind === 'string' &&
        inRange(e.slot, last, Number.MAX_SAFE_INTEGER),
      'Check UE identities and event ordering.',
    );
    last = e.slot;
  }
  valid(
    events.some((e) => e.ue === 'X' && e.kind === 'registration-rejected') &&
      !events.some((e) => e.ue === 'X' && ['registered', 'pdu-session'].includes(e.kind)),
    'Unknown subscriber rejection is missing or inconsistent.',
  );
  const owners = new Map(),
    addresses = [new Set(), new Set()];
  for (const ue of devices) {
    const rows = events.filter((e) => e.ue === ue);
    const order = [...stages, 'release', ...stages, 'release'];
    valid(
      rows.length === order.length && rows.every((e, i) => e.kind === order[i]),
      'UE ' + ue + ' must connect, release, reconnect and release cleanly.',
    );
    for (const n of [0, 1]) {
      const pdu = rows[n * (stages.length + 1) + stages.length - 1],
        release = rows[(n + 1) * (stages.length + 1) - 1];
      valid(
        validIP(pdu.ip) && !addresses[n].has(pdu.ip) && inRange(pdu.rnti, 1, 0xffef),
        'Invalid or duplicate UE assignment.',
      );
      addresses[n].add(pdu.ip);
      if (!n) {
        valid(
          pdu.slot <= trace.firstSlot && release.slot >= trace.firstSlot + 8 * interval,
          'Data window outside session.',
        );
        valid(!owners.has(pdu.rnti), 'Duplicate C-RNTI.');
        owners.set(pdu.rnti, ue);
      } else {
        valid(
          !devices.some(
            (other) =>
              other !== ue &&
              events.some(
                (e) =>
                  e.ue === other &&
                  e.kind === 'pdu-session' &&
                  e.slot >= trace.firstSlot + 8 * interval &&
                  e.rnti === pdu.rnti,
              ),
          ),
          'Duplicate reconnect C-RNTI.',
        );
      }
    }
  }
  return owners;
}

export function reviewTrace(trace) {
  valid(
    trace?.format === format && trace.profile === profile && ['fixture', 'oai'].includes(trace.source),
    'Expected a Fluxbench n78 session trace.',
  );
  valid(
    typeof trace.runId === 'string' &&
      /^[A-Za-z0-9_-]{1,80}$/.test(trace.runId) &&
      inRange(trace.firstSlot, 0, 1e9) &&
      trace.cleanStart === true &&
      trace.cleanStop === true,
    'Missing run identity or clean startup and shutdown.',
  );
  const owners = connections(trace);
  const periods = schedule().map((p) => ({
    ...p,
    terminals: Object.fromEntries(
      devices.map((ue) => [
        ue,
        {
          grants: 0,
          resourceBlocks: 0,
          decodedBytes: 0,
          bytes: 0,
          retries: 0,
          mcsSum: 0,
        },
      ]),
    ),
  }));
  const loss = trace.impairment;
  valid(
    loss &&
      inRange(loss.start, 0, 8 * interval - 1) &&
      inRange(loss.end, loss.start + 1, Math.min(8 * interval, loss.start + slotRate)),
    'Missing bounded channel impairment.',
  );
  valid(
    Array.isArray(trace.grants) && trace.grants.length > 0 && trace.grants.length <= 320000,
    'Expected 1–320,000 data grants.',
  );
  const pending = new Map(),
    sample = [];
  let previous = -1,
    direction,
    occupied = [],
    recovered = 0,
    failed = 0;
  for (const row of trace.grants) {
    valid(Array.isArray(row) && row.length === 10, 'Invalid grant tuple.');
    const [absoluteSlot, rnti, dir, first, count, mcs, pid, round, tbs, ack] = row;
    valid(
      inRange(absoluteSlot, trace.firstSlot, trace.firstSlot + 8 * interval - 1),
      'Grant outside the traffic experiment.',
    );
    const slot = absoluteSlot - trace.firstSlot;
    valid(slot >= previous, 'Out-of-order slot.');
    const period = periods[Math.floor(slot / interval)];
    const ue = owners.get(rnti);
    valid(
      ue && dir === period.direction && period.active.includes(ue),
      'Unexpected user data in slot ' + absoluteSlot + '. Check grant ownership, direction and idle queues.',
    );
    valid(
      inRange(first, 0, 105) &&
        inRange(count, 1, 106 - first) &&
        inRange(mcs, 0, 28) &&
        inRange(pid, 0, 15) &&
        inRange(round, 0, 3) &&
        inRange(tbs, 1, 106 * 14 * 12) &&
        typeof ack === 'boolean',
      'Invalid PRB, MCS, HARQ or TBS in slot ' + absoluteSlot + '.',
    );
    if (slot !== previous) {
      direction = dir;
      occupied = [];
      previous = slot;
    }
    valid(
      dir === direction && !occupied.some(([a, b]) => first < b && first + count > a),
      'Overlapping allocation in slot ' + absoluteSlot + '.',
    );
    occupied.push([first, first + count]);
    const key = ue + '-' + dir + '-' + pid,
      last = pending.get(key);
    valid(
      round === 0
        ? !last
        : last &&
            last.round + 1 === round &&
            last.tbs === tbs &&
            last.slot < slot &&
            last.period === period.index,
      'Invalid HARQ history in slot ' + absoluteSlot + '.',
    );
    const induced = last?.induced || (slot >= loss.start && slot < loss.end);
    if (ack) {
      if (last?.induced) recovered++;
      pending.delete(key);
    } else {
      failed++;
      pending.set(key, { slot, tbs, round, period: period.index, induced });
    }
    const stats = period.terminals[ue];
    stats.grants++;
    stats.resourceBlocks += count;
    stats.mcsSum += mcs;
    if (round) stats.retries++;
    if (ack) stats.decodedBytes += tbs;
    if (stats.grants <= 3 || (sample.length < 100 && (round || !ack))) sample.push(row);
  }
  valid(!pending.size && recovered > 0, 'Missing HARQ recovery after the controlled loss.');
  valid(Array.isArray(trace.payloads) && trace.payloads.length === 8, 'Missing endpoint receipts.');
  const proofs = new Set();
  for (const proof of trace.payloads) {
    valid(proof && inRange(proof.period, 0, 7) && devices.includes(proof.ue), 'Invalid endpoint receipt.');
    const period = periods[proof.period],
      stats = period.terminals[proof.ue];
    valid(
      period.direction === proof.direction && period.active.includes(proof.ue) && !stats.bytes,
      'Unexpected or duplicate endpoint receipt.',
    );
    valid(
      inRange(proof.txBytes, 1, stats.decodedBytes) &&
        proof.txBytes === proof.rxBytes &&
        digest(proof.txSha256) &&
        proof.txSha256 === proof.rxSha256 &&
        !proofs.has(proof.txSha256),
      'Endpoint lengths or SHA-256 digests do not match unique delivered data.',
    );
    proofs.add(proof.txSha256);
    stats.bytes = proof.rxBytes;
  }
  for (const p of periods) {
    for (const ue of p.active)
      valid(p.terminals[ue].bytes > 0, 'UE ' + ue + ' starved in interval ' + (p.index + 1) + '.');
  }
  const bytes = trace.payloads.reduce((sum, p) => sum + p.rxBytes, 0);
  return {
    runId: trace.runId,
    profile,
    periods,
    grants: trace.grants.length,
    decodedBytes: bytes,
    failed,
    recovered,
    throughputMbps: (bytes * 8) / 80e6,
    attemptBler: failed / trace.grants.length,
    events: trace.events.map(({ ue, kind, slot, rnti, ip }) => ({ ue, kind, slot, rnti, ip })),
    sample,
  };
}
