import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync, mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {sandboxInvocation, sandboxAvailable} from '../../native/sandbox.mjs';

test('Ubuntu launcher explicitly requests a user namespace and resolves alternatives read-only', () => {
  const {args} = sandboxInvocation('python3', [], '/tmp/probe');
  assert.ok(args.includes('--unshare-user'));
  assert.ok(args.includes('--disable-userns'));
  if (existsSync('/etc/alternatives')) {
    const i = args.indexOf('/etc/alternatives');
    assert.deepEqual(args.slice(i-1, i+2), ['--ro-bind', '/etc/alternatives', '/etc/alternatives']);
  }
  assert.ok(!args.includes('/etc'));
});

test('native self-test as an ordinary user, including a real alternatives link', {
  skip: !process.env.CI && !sandboxAvailable() && 'Linux namespace sandbox unavailable'
}, t => {
  assert.notEqual(process.getuid(), 0, 'Use an unprivileged user for foundation tests');
  assert.equal(sandboxAvailable(), true);
  const root = mkdtempSync(path.join(tmpdir(), 'fluxbench-foundation-'));
  t.after(() => rmSync(root, {recursive:true, force:true}));
  // awk uses the same two-link lookup as an alternatives-managed python3.
  const call = sandboxInvocation('/usr/bin/awk', ['BEGIN {print 6*7}'], root);
  const result = spawnSync(call.command, call.args, {env:call.env, encoding:'utf8', timeout:5000});
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trim(), '42');
});
