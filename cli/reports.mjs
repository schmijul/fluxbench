import path from 'node:path';
import { mkdir, writeFile, rename, rm } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';

export function exitCode(report) {
  if (report.status === 'passed' || (report.status === 'completed' && report.backend === 'lab')) return 0;
  return report.status === 'failed' ? 1 : 2;
}

function xml(value) {
  return String(value ?? '').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g,'').replace(/[<>&"']/g,
    c => ({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;',"'":'&apos;'}[c]));
}

export function junit(report) {
  const cases = [];
  let failures = 0;
  let errors = 0;
  for (const check of report.checks || []) {
    const name = xml(check.label || check.id || check.signal || 'Check');
    let body = '';
    if (check.status === 'error') {
      errors++;
      body = '<error message="' + xml(check.message || 'Check could not run') + '"/>';
    } else if (!check.passed) {
      failures++;
      const reason = check.message || `At ${check.atMs ?? '?'} ms expected ${JSON.stringify(check.expected)}, observed ${JSON.stringify(check.actual)}`;
      body = '<failure message="' + xml(reason) + '"/>';
    }
    cases.push('<testcase name="' + name + '">' + body + '</testcase>');
  }
  if (report.status === 'failed' && !failures) {
    failures++;
    cases.push('<testcase name="Run"><failure message="' + xml(report.diagnostics?.join('; ') || 'Assertion failed') + '"/></testcase>');
  } else if (!errors && !(['passed','failed'].includes(report.status) || (report.status === 'completed' && report.backend === 'lab'))) {
    errors++;
    cases.push('<testcase name="Run"><error type="' + xml(report.status) + '" message="' + xml(report.diagnostics?.join('; ')) + '"/></testcase>');
  }
  if (!cases.length) cases.push('<testcase name="Run"/>');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<testsuite name="Fluxbench ${xml(report.backend)}" tests="${cases.length}" failures="${failures}" errors="${errors}">\n${cases.join('\n')}\n</testsuite>\n`;
}

export async function atomicFile(file, data) {
  const temporary = file + '.' + randomUUID() + '.tmp';
  try {
    await writeFile(temporary,data,{flag:'wx'});
    await rename(temporary,file);
  } finally { await rm(temporary,{force:true}); }
}

export async function writeReport(directory, report, projectText) {
  await mkdir(directory,{recursive:true});
  if (projectText) await atomicFile(path.join(directory,'project.fluxbench.json'),projectText);
  await atomicFile(path.join(directory,'trace.json'),JSON.stringify({backend:report.backend,timeUnit:report.timeUnit,events:report.trace || []},null,2)+'\n');
  await atomicFile(path.join(directory,'junit.xml'),junit(report));
  await atomicFile(path.join(directory,'report.json'),JSON.stringify(report,null,2)+'\n');
}

export function failure(backend, message, status='error') {
  return {version: backend === 'fpga' ? 3 : backend === 'sil' ? 2 : 1, backend, status, timeUnit:'us', trace:[], checks:[], firstMismatch:null, diagnostics:[message]};
}
