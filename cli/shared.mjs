import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// Pass the original JSON as text to preserve numbers and digests across JS.
// The only Python search path added here belongs to the source checkout.
export function sharedProject({ action, text }, signal) {
  if (!['convert', 'inspect', 'run'].includes(action) || typeof text !== 'string')
    throw Error('Choose a shared project action and a JSON file.');
  const script = [
    'import sys',
    'sys.path.insert(0,sys.argv[1])',
    'from fluxbench import shared',
    'print(shared.encode(shared.execute(sys.argv[2], shared.parse(sys.stdin.buffer.read()))))',
  ].join('\n');
  const args = ['-I', '-c', script, fileURLToPath(new URL('../python/', import.meta.url)), action];
  return new Promise((resolve, reject) => {
    const child = execFile(process.env.FLUXBENCH_PYTHON || 'python3', args,
      { signal, maxBuffer: 8 * 1024 * 1024 }, (error, stdout) => {
        if (error) reject(Error('Check the project format, hashes and Python installation.'));
        else resolve({ document: stdout.trim() });
      });
    child.stdin.on('error', reject);
    child.stdin.end(text);
  });
}
