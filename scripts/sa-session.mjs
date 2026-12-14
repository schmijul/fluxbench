#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { configuration, preflight, sha256, trial } from '../native/sa/controller.mjs';
import { profile } from '../dist/studio/radio-session-core.mjs';

export async function capabilities() {
  try {
    const config = await configuration();
    await preflight(config);
    return { available: true, profile };
  } catch (e) {
    return {
      available: false,
      reason:
        e.code || e instanceof SyntaxError
          ? 'Check the local OAI manifest, archive folder and Docker permissions.'
          : e.message,
    };
  }
}
export async function runSession(input) {
  if (!input || Object.keys(input).length !== 1 || input.scenario !== 'n78-two-ue')
    throw Error('Choose the n78-two-ue scenario. The local operator owns the topology.');
  const cancel = new AbortController();
  const abort = () => cancel.abort();
  const deadline = setTimeout(abort, 1180000);
  process.on('SIGTERM', abort);
  process.on('SIGINT', abort);
  try {
    const config = await configuration();
    await preflight(config);
    const archive = await mkdtemp(join(config.archiveRoot, 'session-'));
    const report = {
      format: 'fluxbench.sa.report.v1',
      profile,
      status: 'pending',
      operatorArchive: basename(archive),
      composeSha256: config.composeSha256,
      images: Object.fromEntries(
        Object.entries(config.spec.services).map(([k, v]) => [k, v.image.split('@')[1]]),
      ),
      cycles: [],
    };
    const payloadHashes = new Set();
    for (let i = 0; i < 3; i++) {
      const progress = (n) => process.send?.({ progress: (i + n) / 3 });
      progress(0.08);
      const { trace, summary } = await trial(config, cancel.signal, progress);
      const raw = JSON.stringify(trace);
      const file = 'trial-' + (i + 1) + '.json';
      await writeFile(join(archive, file), raw, { flag: 'wx', mode: 0o600 });
      if (trace.source !== 'oai' || report.cycles.some((c) => c.runId === trace.runId))
        throw Error('Missing a fresh RFsimulator cold start.');
      for (const row of trace.payloads) {
        if (payloadHashes.has(row.txSha256)) throw Error('A previous endpoint payload was reused.');
        payloadHashes.add(row.txSha256);
      }
      report.cycles.push({ ...summary, file, sha256: sha256(raw), payloads: trace.payloads });
      progress(1);
    }
    cancel.signal.throwIfAborted();
    report.status = 'passed';
    await writeFile(join(archive, 'report.json'), JSON.stringify(report, null, 2), {
      flag: 'wx',
      mode: 0o600,
    });
    return report;
  } finally {
    process.off('SIGTERM', abort);
    process.off('SIGINT', abort);
    clearTimeout(deadline);
  }
}
async function main() {
  const { values } = parseArgs({ options: { out: { type: 'string' }, check: { type: 'boolean' } } });
  if (values.check) {
    const status = await capabilities();
    console.log(JSON.stringify(status, null, 2));
    if (!status.available) process.exitCode = 2;
    return;
  }
  if (!values.out) throw Error('Usage: node scripts/sa-session.mjs --out report.json');
  const status = await capabilities();
  let report = { format: 'fluxbench.sa.report.v1', profile, status: 'unavailable', error: status.reason };
  if (status.available) {
    try {
      report = await runSession({ scenario: 'n78-two-ue' });
    } catch (e) {
      report = { ...report, status: 'failed', error: e.message };
    }
  }
  await writeFile(values.out, JSON.stringify(report, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  console.log('5G SA · ' + report.status + ' · ' + (report.error || values.out));
  if (report.status !== 'passed') process.exitCode = status.available ? 1 : 2;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main().catch((e) => {
    console.error(e.message);
    process.exitCode = 2;
  });
