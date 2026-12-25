/** package.json is the source; generate the committed offline/Python mirrors. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('../', import.meta.url));
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const mode = process.argv[2] ?? '--check';
if (!['--check', '--write'].includes(mode) || process.argv.length > 3) throw Error('Use --check or --write');
const version = JSON.parse(read('package.json')).version;
if (!/^\d+\.\d+\.\d+(?:-dev\.\d+)?$/.test(version)) throw Error('Unsupported release version');
const pythonVersion = version.replace('-dev.', '.dev');
let mismatches = [];
function mirror(file, pattern, replacement, expectedCount = 1) {
  const old = read(file);
  if ([...old.matchAll(pattern)].length !== expectedCount) throw Error(`Missing or ambiguous version in ${file}`);
  const next = old.replace(pattern, replacement);
  if (old === next) return;
  mismatches.push(file);
  if (mode === '--write') fs.writeFileSync(path.join(root, file), next);
}
const lockFile = 'package-lock.json';
const lock = JSON.parse(read(lockFile));
if (!lock.packages?.['']) throw Error('Missing root lock package');
if (lock.version !== version || lock.packages[''].version !== version) {
  mismatches.push(lockFile);
  lock.version = lock.packages[''].version = version;
  if (mode === '--write') fs.writeFileSync(path.join(root, lockFile), JSON.stringify(lock, null, 2) + '\n');
}
mirror('python/pyproject.toml', /^version = "[^"]+"$/gm, `version = "${pythonVersion}"`);
mirror('python/fluxbench/__init__.py', /^__version__ = "[^"]+"$/gm, `__version__ = "${pythonVersion}"`);
mirror('dist/index.html', /class="version">v[^<]+<\/span>/g, `class="version">v${version}</span>`);
if (mismatches.length && mode === '--check') throw Error(`Version mirrors out of date: ${mismatches.join(', ')}. Run node scripts/sync-version.mjs --write.`);
console.log(`Version ${version} (${pythonVersion}) ${mode === '--write' ? 'synchronized' : 'verified'}`);
