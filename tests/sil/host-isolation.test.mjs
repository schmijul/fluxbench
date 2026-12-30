import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, writeFile, rm, readdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {runReferenceHost} from '../../native/sil/host.mjs';

test('SIL Python and C++ hosts cannot read synthetic CI secrets or write to a sibling', {
  skip: process.env.FLUXBENCH_RUN_SIL_INTEGRATION !== '1'
}, async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'flux-host-'));
  const previous = process.env.CI_SECRET;
  t.after(async () => {
    if (previous === undefined) delete process.env.CI_SECRET;
    else process.env.CI_SECRET = previous;
    await rm(root, {recursive:true, force:true});
  });
  process.env.CI_SECRET = 'synthetic-canary-123';
  const file = JSON.stringify(path.join(root, 'outside'));
  for (const [language, code] of [
    ['python', `import os, sys
assert 'CI_SECRET' not in os.environ
try: open(${file}, 'w')
except OSError: pass
else: raise RuntimeError('sibling writable')
print('synthetic-canary-123', file=sys.stderr)`],
    ['cpp', `#include <cstdlib>
#include <fstream>
#include <iostream>
int main() {
  std::cerr << "synthetic-canary-123";
  return std::getenv("CI_SECRET") || std::ofstream(${file}).good();
}`]
  ]) {
    const sourcePath = path.join(root, language);
    await writeFile(sourcePath, code);
    const result = await runReferenceHost({language, sourcePath, deadlineUs:1, pollUs:1}, {}, {});
    assert.equal(result.code, 0);
    assert.doesNotMatch(JSON.stringify(result), /synthetic-canary/);
    assert.ok(!(await readdir(root)).includes('outside'));
  }
});
