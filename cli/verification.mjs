import path from 'node:path';
import { mkdir, readFile, stat } from 'node:fs/promises';
import { atomicFile, junit } from './reports.mjs';
import { executeProject } from './runner.mjs';
import { digest, resolveInput } from './workspace.mjs';
import { verificationHtml } from './verification-html.mjs';

const MAX_MANIFEST_BYTES = 64 * 1024;
const MAX_CASES = 32;

function label(value) {
  return typeof value === 'string' && value.length <= 160 && value.trim() && !/[\x00-\x1f]/.test(value);
}

export function parseSuite(source) {
  const suite = JSON.parse(source);
  if (suite?.format !== 'fluxbench-verification' || suite.version !== 1 || !label(suite.name)) {
    throw new Error('Expected a named fluxbench-verification v1 suite.');
  }
  if (!Array.isArray(suite.cases) || suite.cases.length < 1 || suite.cases.length > MAX_CASES) {
    throw new Error(`Define between 1 and ${MAX_CASES} verification cases.`);
  }
  const ids = new Set();
  const cases = suite.cases.map((entry, index) => {
    const { id, name, project, backend, expect } = entry ?? {};
    const prefix = `Case ${index + 1}`;
    if (typeof id !== 'string' || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(id) || ids.has(id)) {
      throw new Error(`${prefix} must have a unique lowercase ID with letters, digits or hyphens.`);
    }
    ids.add(id);
    if (!label(name) || typeof project !== 'string' || !project.endsWith('.fluxbench.json') ||
        path.isAbsolute(project) || /[\x00-\x1f]/.test(project)) {
      throw new Error(`${prefix} must have a name and a workspace-relative .fluxbench.json project path.`);
    }
    if (!['fpga', 'sil'].includes(backend)) throw new Error(`${prefix} must use the fpga or sil backend.`);
    if (!['passed', 'failed', 'completed'].includes(expect?.status) ||
        (Object.hasOwn(expect, 'checkId') && !label(expect.checkId)) ||
        (Object.hasOwn(expect, 'signal') && (!label(expect.signal) || !expect.checkId)) ||
        (expect.status === 'failed' && !expect.checkId)) {
      throw new Error(`${prefix} must expect passed, failed or completed. A failure expectation or a signal requires a checkId.`);
    }
    if (expect.status === 'completed' && (backend !== 'fpga' || expect.checkId)) {
      throw new Error(`${prefix} can expect completed only for an FPGA run without a named check.`);
    }
    return { id, name, project, backend, expect: {
      status: expect.status,
      ...(expect.checkId && { checkId: expect.checkId }),
      ...(expect.signal && { signal: expect.signal }),
    } };
  });
  return { name: suite.name, cases };
}

function matches(check, expected) {
  return check && check.id === expected.checkId && (!expected.signal || check.signal === expected.signal);
}

export function evaluateCase(expected, report) {
  if (!['passed', 'failed', 'completed'].includes(report.status)) {
    return { status: 'error', reason: report.diagnostics?.[0] || `Backend reported ${report.status}.` };
  }
  if (report.status !== expected.status) {
    return { status: 'failed', reason: `Expected ${expected.status}. Backend reported ${report.status}.` };
  }
  if (expected.status === 'completed') return { status: 'error', reason: 'HDL reference not checked; compilation alone cannot pass verification.' };
  const target = [expected.checkId, expected.signal].filter(Boolean).join(' on ');
  if (expected.status === 'failed') {
    return matches(report.firstMismatch, expected)
      ? { status: 'passed', reason: `Observed the expected failure at ${target}.` }
      : { status: 'failed', reason: `Expected the first failure at ${target}.` };
  }
  const check = expected.checkId && report.checks?.find(check => check.passed === true && matches(check, expected));
  if (expected.checkId && !check) {
    return { status: 'failed', reason: `The backend did not report a passing ${target} check.` };
  }
  return { status: 'passed', reason: check?.label ?? 'The backend passed.' };
}

async function loadSuite(workspace, relativePath) {
  const file = await resolveInput(workspace, relativePath);
  const info = await stat(file);
  if (!info.isFile() || info.size > MAX_MANIFEST_BYTES) throw new Error('Choose a verification suite file up to 64 KiB.');
  const contents = await readFile(file);
  if (contents.length > MAX_MANIFEST_BYTES) throw new Error('The verification suite exceeds 64 KiB.');
  return {
    ...parseSuite(contents.toString('utf8')),
    manifest: { path: path.relative(workspace, file).split(path.sep).join('/'), sha256: digest(contents) },
  };
}

export async function executeVerification({ workspace, relativePath, outDir, signal, trustedSourceSha256 }) {
  const suite = await loadSuite(workspace, relativePath);
  await mkdir(outDir, { recursive: true });
  const cases = [];
  const counts = { passed: 0, failed: 0, error: 0 };
  for (const { id, name, project, backend, expect: expected } of suite.cases) {
    const entry = { id, name, project, backend, expected, observed: null, reportPath: null };
    let outcome;
    if (signal?.aborted) {
      outcome = { status: 'error', reason: 'Run cancelled before this case started.' };
    } else {
      try {
        const report = await executeProject({
          workspace, relativePath: project, backend, outDir: path.join(outDir, 'cases', id), signal, trustedSourceSha256,
        });
        entry.reportPath = `cases/${id}/report.json`;
        entry.observed = { status: report.status, firstMismatch: report.firstMismatch, provenance: report.provenance };
        outcome = evaluateCase(expected, report);
      } catch (error) {
        outcome = { status: 'error', reason: error.message };
      }
    }
    counts[outcome.status]++;
    cases.push({ ...entry, ...outcome });
  }
  const status = counts.error > 0 || signal?.aborted ? 'error' : counts.failed > 0 ? 'failed' : 'passed';
  const report = { format: 'fluxbench-verification-report', version: 1, name: suite.name, manifest: suite.manifest, status, counts, cases };
  const checks = cases.map(entry => ({ label: entry.name, passed: entry.status === 'passed', status: entry.status, message: entry.reason }));
  const diagnostics = signal?.aborted ? ['Verification cancelled.'] : [];
  await atomicFile(path.join(outDir, 'index.html'), verificationHtml(report));
  await atomicFile(path.join(outDir, 'junit.xml'), junit({ backend: suite.name, status, checks, diagnostics }));
  await atomicFile(path.join(outDir, 'report.json'), JSON.stringify(report, null, 2) + '\n');
  return report;
}
