import test from 'node:test';
import {spawnSync} from 'node:child_process';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';

// Exercise the real test entry point in a child, hiding one required tool.
// The version stub is used only in the negative bubblewrap case so this
// regression can also run on hosts without Verilator.
for (const missing of ['bubblewrap', 'verilator']) {
  test('CI rejects missing ' + missing + ' before it can skip HDL cases', () => {
    const code = `
      import fs from 'node:fs';
      import cp from 'node:child_process';
      import {syncBuiltinESMExports} from 'node:module';
      const original = cp.spawn;
      if ('${missing}' === 'bubblewrap') {
        const exists = fs.existsSync;
        fs.existsSync = p => p !== '/usr/bin/bwrap' && exists(p);
        cp.spawn = (cmd, ...args) => cmd === 'verilator'
          ? original('/usr/bin/printf', ['Verilator 5.032'])
          : original(cmd, ...args);
      } else {
        cp.spawn = (cmd, ...args) => original(cmd === 'verilator' ? '/absent/verilator' : cmd, ...args);
      }
      syncBuiltinESMExports();
      await import('./tests/fpga/native.test.mjs');
    `;
    const result = spawnSync(process.execPath, ['--input-type=module','-e',code], {
      env:{CI:'true'}, encoding:'utf8', timeout:15000,
      cwd:fileURLToPath(new URL('../..', import.meta.url))
    });
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(result.stderr, missing === 'bubblewrap' ? /namespace sandbox/ : /Verilator was not found/);
  });
}
