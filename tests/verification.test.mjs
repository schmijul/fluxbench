import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { evaluateCase, executeVerification, parseSuite } from '../cli/verification.mjs';

const expectedFailure = { status: 'failed', checkId: 'output', signal: 'led' };
const expectedPass = { ...expectedFailure, status: 'passed' };
const verificationCase = {
  id: 'output-check',
  name: 'Check <LED> & output',
  project: 'missing.fluxbench.json',
  backend: 'fpga',
  expect: expectedFailure,
};

function manifest(cases) {
  return JSON.stringify({ format: 'fluxbench-verification', version: 1, name: 'Output & timing', cases });
}

test('expected failures require the first mismatch to match both the check and signal', () => {
  const firstMismatch = { id: 'output', signal: 'led' };
  assert.equal(evaluateCase(expectedFailure, { status: 'failed', firstMismatch }).status, 'passed');

  const checks = [{ ...firstMismatch, passed: false }];
  for (const mismatch of [{ ...firstMismatch, signal: 'button' }, { ...firstMismatch, id: 'input' }, null]) {
    assert.equal(evaluateCase(expectedFailure, { status: 'failed', firstMismatch: mismatch, checks }).status, 'failed');
  }
  assert.equal(evaluateCase(expectedFailure, { status: 'passed' }).status, 'failed');
});

test('backend errors cannot satisfy an expected failure', () => {
  const firstMismatch = { id: 'output', signal: 'led' };
  for (const status of ['error', 'unavailable']) {
    const diagnostics = ['The backend could not run.'];
    assert.deepEqual(evaluateCase(expectedFailure, { status, firstMismatch, diagnostics }), {
      status: 'error', reason: diagnostics[0],
    });
  }
});

test('a passing backend must report the required check as passing', () => {
  const check = { id: 'output', signal: 'led', passed: true };
  assert.equal(evaluateCase(expectedPass, { status: 'passed', checks: [check] }).status, 'passed');
  for (const checks of [undefined, [], [{ ...check, signal: 'button' }], [{ ...check, passed: false }]]) {
    assert.equal(evaluateCase(expectedPass, { status: 'passed', checks }).status, 'failed');
  }
});

test('an FPGA smoke case cannot succeed without a numerical assertion', () => {
  const expect = { status: 'completed' };
  assert.equal(parseSuite(manifest([{ ...verificationCase, expect }])).cases[0].expect.status, 'completed');
  assert.equal(evaluateCase(expect, { status: 'completed' }).status, 'error');
  assert.equal(evaluateCase(expectedPass, { status: 'completed' }).status, 'failed');
  assert.throws(() => parseSuite(manifest([{ ...verificationCase, backend: 'sil', expect }])), /only for an FPGA run/);
});

test('suite manifests require valid cases and exclude the lab backend', () => {
  assert.deepEqual(parseSuite(manifest([verificationCase])).cases, [verificationCase]);
  assert.throws(() => parseSuite(manifest([{ ...verificationCase, backend: 'lab' }])), /fpga or sil/);
  assert.throws(() => parseSuite(manifest([verificationCase, verificationCase])), /unique lowercase ID/);
  assert.throws(() => parseSuite(manifest([{ ...verificationCase, id: '../escape' }])), /unique lowercase ID/);
  assert.throws(() => parseSuite(manifest([{ ...verificationCase, expect: { status: 'failed' } }])), /requires a checkId/);
  assert.throws(() => parseSuite(manifest([{ ...verificationCase, expect: { status: 'passed', signal: 'led' } }])), /requires a checkId/);
});

test('a missing project records a suite error and writes case and suite evidence', async t => {
  const workspace = await mkdtemp(path.join(tmpdir(), 'fluxbench-verification-'));
  t.after(() => rm(workspace, { recursive: true, force: true }));
  const relativePath = 'verification.json';
  const suiteManifest = manifest([verificationCase]);
  await writeFile(path.join(workspace, relativePath), suiteManifest);

  const outDir = path.join(workspace, 'evidence');
  const result = await executeVerification({ workspace, relativePath, outDir });
  const readEvidence = filename => readFile(path.join(outDir, filename), 'utf8');
  assert.equal(result.status, 'error');
  assert.equal(result.version, 2);
  assert.deepEqual(result.counts, { passed: 0, failed: 0, error: 1 });
  assert.deepEqual(result.manifest, {
    path: relativePath,
    sha256: createHash('sha256').update(suiteManifest).digest('hex'),
  });
  const savedReport = JSON.parse(await readEvidence('report.json'));
  assert.deepEqual(savedReport, JSON.parse(JSON.stringify(result)));

  const [entry] = result.cases;
  assert.equal(entry.status, 'error');
  assert.equal(entry.observed.status, 'error');
  assert.equal(entry.observed.firstMismatch, null);
  assert.match(entry.reason, /Missing workspace input: missing\.fluxbench\.json/);
  assert.equal(entry.reportPath, 'cases/output-check/report.json');
  const caseReport = JSON.parse(await readEvidence(entry.reportPath));
  assert.deepEqual(caseReport.provenance, savedReport.cases[0].observed.provenance);
  assert.deepEqual(caseReport.diagnostics, [entry.reason]);
  assert.deepEqual(JSON.parse(await readEvidence('cases/output-check/trace.json')).events, []);

  const junit = await readEvidence('junit.xml');
  assert.match(junit, /tests="1" failures="0" errors="1"/);
  assert.match(junit, /<testcase name="Check &lt;LED&gt; &amp; output"><error /);
  assert.match(await readEvidence('cases/output-check/junit.xml'), /tests="1" failures="0" errors="1"/);
  const html = await readEvidence('index.html');
  assert.match(html, /Check &lt;LED&gt; &amp; output/);
  assert.match(html, /href="cases\/output-check\/report\.json"/);
  assert.match(html, /href="cases\/output-check\/trace\.json"/);
});

test('a suite cancelled before the first case still writes its summary', async t => {
  const workspace = await mkdtemp(path.join(tmpdir(), 'fluxbench-verification-'));
  t.after(() => rm(workspace, { recursive: true, force: true }));
  const relativePath = 'verification.json';
  await writeFile(path.join(workspace, relativePath), manifest([verificationCase]));

  const outDir = path.join(workspace, 'evidence');
  const result = await executeVerification({ workspace, relativePath, outDir, signal: AbortSignal.abort() });
  assert.equal(result.status, 'error');
  assert.deepEqual(result.counts, { passed: 0, failed: 0, error: 1 });
  const [entry] = result.cases;
  assert.equal(entry.observed, null);
  assert.equal(entry.reportPath, null);
  assert.match(entry.reason, /cancelled/i);
  assert.deepEqual((await readdir(outDir)).sort(), ['index.html', 'junit.xml', 'report.json']);
});
