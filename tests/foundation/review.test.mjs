import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';

test('F-08 records evidence or a reason to defer every phase 0–2 acceptance item', async () => {
  const root = new URL('../../', import.meta.url);
  const review = await readFile(new URL('docs/foundation-review.md', root), 'utf8');
  const required = new Set([
    '0.1', '0.2', '0.3', '0.4', '0.5',
    '1.1', '1.2', '1.3', '1.4', '1.5', '1.6',
    ...['integers', 'boards', 'pin', 'pullup', 'peripherals', 'widths', 'assert', 'surface',
      'ber', 'units', 'minus', 'lc'].map(name => '1.7-' + name),
    '2.1', '2.2', '2.3', '2.4', '2.5', '2.6', '2.7', '2.8',
  ]);
  for (const row of review.split('\n').filter(line => /^\| [012]\./.test(line))) {
    const [, id, status, evidence, reason] = row.split('|').map(cell => cell.trim());
    assert.ok(required.delete(id), 'Unknown or duplicate item ' + id);
    assert.ok(reason?.length > 20, 'Missing finding or reason for ' + id);
    assert.ok(['checked', 'deferred'].includes(status), id);
    if (status === 'deferred') {
      assert.equal(evidence, '—', 'Do not count deferred work as a test pass');
      continue;
    }
    const files = [...evidence.matchAll(/`(tests\/[\w./-]+)`/g)];
    assert.ok(files.length, 'Missing test for ' + id);
    for (const [, file] of files) assert.ok((await stat(new URL(file, root))).isFile(), file);
  }
  assert.deepEqual([...required], []);
});
