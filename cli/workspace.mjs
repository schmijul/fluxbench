import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { realpath, readdir, stat, readFile } from 'node:fs/promises';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

export const digest = data => createHash('sha256').update(data).digest('hex');

function inside(root, target) {
  const relative = path.relative(root, target);
  return relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
}

export async function resolveInput(workspace, reference) {
  if (typeof reference !== 'string' || !reference || path.isAbsolute(reference) || reference.includes('\0')) {
    throw new Error('Choose a workspace-relative input path.');
  }
  const root = await realpath(workspace);
  const requested = path.resolve(root, reference);
  if (!inside(root, requested)) throw new Error('Input is outside the selected workspace.');
  let file;
  try { file = await realpath(requested); }
  catch { throw new Error('Missing workspace input: ' + reference); }
  if (!inside(root, file)) throw new Error('Input resolves outside the selected workspace: ' + reference);
  return file;
}

const ignored = new Set(['.git', '.fluxbench', 'node_modules', '__pycache__']);
const byName = (a, b) => a < b ? -1 : a > b ? 1 : 0;

async function visitEntries(folder, visitor) {
  const entries = await readdir(folder, { withFileTypes: true });
  for (const entry of entries.sort((a,b) => byName(a.name,b.name))) {
    if (ignored.has(entry.name)) continue;
    const file = path.join(folder, entry.name);
    if (entry.isSymbolicLink()) {
      await visitor(file, entry);
    } else if (entry.isDirectory()) {
      await visitEntries(file, visitor);
    } else if (entry.isFile()) {
      await visitor(file, entry);
    }
  }
}

function gitInfo(file) {
  const directory = path.dirname(file);
  const git = (...args) => execFileSync('git', ['-C', directory, ...args], {
    encoding: 'utf8', timeout: 3000, stdio: ['ignore', 'pipe', 'ignore']
  }).trim();
  try {
    const commit = git('rev-parse', 'HEAD');
    let tracked = true;
    try { git('ls-files', '--error-unmatch', '--', path.basename(file)); }
    catch { tracked = false; }
    const dirty = !tracked || Boolean(git('status', '--porcelain', '--', path.basename(file)));
    return { commit, tracked, dirty };
  } catch { return {}; }
}

async function fingerprint(file, root) {
  const hash = createHash('sha256');
  let bytes = 0;
  for await (const chunk of createReadStream(file)) { hash.update(chunk); bytes += chunk.length; }
  return { path: path.relative(root,file).split(path.sep).join('/'), bytes, sha256: hash.digest('hex'), ...gitInfo(file) };
}

export async function provenance(project, workspace, projectPath, backend) {
  const root = await realpath(workspace);
  const sources = project.backends?.[backend]?.inputs ?? [];
  if (!Array.isArray(sources) || sources.some(p => typeof p !== 'string')) throw new Error('Backend inputs must be an array of workspace-relative paths.');
  const references = new Set();
  if (projectPath) references.add(await resolveInput(root, path.relative(root, projectPath)));
  for (const ref of sources) {
    const file = await resolveInput(root, ref);
    const info = await stat(file);
    if (info.isFile()) references.add(file);
    else if (info.isDirectory()) {
      await visitEntries(file, async (child, entry) => {
        if (entry.isSymbolicLink()) throw new Error('Use explicit file inputs for symbolic links: ' + path.relative(root, child));
        references.add(child);
      });
    } else throw new Error('Expected a source file or directory: ' + ref);
  }
  const files = [];
  for (const file of [...references].sort(byName)) files.push(await fingerprint(file, root));
  return files;
}

export async function loadWorkspaceProject(workspace, relativePath) {
  const file = await resolveInput(workspace, relativePath);
  if (!(await stat(file)).isFile()) throw new Error('Choose a project file.');
  const contents = await readFile(file);
  return {
    file,
    reference: path.relative(await realpath(workspace), file).split(path.sep).join('/'),
    text: contents.toString('utf8'),
    fileSha256: digest(contents),
    fileSize: contents.length,
  };
}
