/** Build the download-only, browser-solver edition. Requires esbuild 0.25.12. */
import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { modules as tools } from '../dist/studio/project.mjs';
import { createRequire } from 'node:module';
const { build } = createRequire(import.meta.url)('esbuild');
const dist = fileURLToPath(new URL('../dist', import.meta.url));
const dest = process.argv[2] || 'Fluxbench.html';
const read = (file) => fs.readFile(path.join(dist, file), 'utf8');

const settings = {
  absWorkingDir: dist,
  bundle: true,
  write: false,
  format: 'esm',
  target: 'es2022',
  minify: true,
  metafile: true,
};

// Refuse unreviewed third-party imports in the self-contained Lab/Studio edition.
// Robotics and its MIT-licensed Three.js bundle are distributed separately.
function offlineText(built) {
  const unexpected = Object.keys(built.metafile.inputs).filter(name =>
    name.split(/[\\/]/).includes('node_modules') || name.includes('robotics/vendor/'));
  if (unexpected.length) throw Error('Review offline third-party notices: ' + unexpected.join(', '));
  return built.outputFiles[0].text;
}
const workerURLs = new Map();
for (const filename of (await fs.readdir(path.join(dist, 'studio'))).sort()) {
  if (!filename.endsWith('-worker.mjs')) continue;
  // Chromium cannot load a module worker from a file-origin blob URL.
  // Compile the complete dependency graph into a classic worker instead.
  const built = await build({ ...settings, format: 'iife', entryPoints: ['studio/' + filename] });
  workerURLs.set(filename, offlineText(built));
}

const plugin = {
  name: 'offline',
  setup(builder) {
    builder.onLoad({ filter: /\.(mjs|js)$/ }, async ({ path: filename }) => {
      let contents = await fs.readFile(filename, 'utf8');
      // Keep an explicit allowlist to prevent dynamic imports from bundling workers.
      if (filename === path.join(dist, 'studio/main.mjs')) {
        const modules = [...tools,'ofdm','network-core'];
        const loader =
          '{' + modules.map((m) => JSON.stringify(m) + ":()=>import('./" + m + ".mjs')").join(',') + '}';
        contents = contents.replace(
          /import\('\.\/' \+ (file|current) \+ '\.mjs'\)/g,
          (_, name) => '(' + loader + ')[' + name + ']()',
        );
        contents = contents.replace("location.href = 'index.html'", "location.hash = 'lab'");
      }
      contents = contents.replace(
        /new Worker\((new URL\(\s*['"][^'"]+-worker\.mjs['"]\s*,\s*import\.meta\.url\s*\)),\s*\{\s*type:\s*['"]module['"],?\s*\}\)/g,
        'new Worker($1)',
      );
      const assets = /new URL\(\s*['"]([^'"]+)['"]\s*,\s*import\.meta\.url\s*\)/g;
      for (const [text, asset] of contents.matchAll(assets)) {
        const worker = workerURLs.get(path.basename(asset));
        if (worker) {
          contents = contents.replace(
            text,
            () => 'offlineWorkerURLs[' + JSON.stringify(path.basename(asset)) + ']',
          );
        } else {
          const data = await fs.readFile(path.resolve(path.dirname(filename), asset));
          contents = contents.replace(text, () =>
            JSON.stringify('data:application/octet-stream;base64,' + data.toString('base64')),
          );
        }
      }
      return { contents, loader: 'js' };
    });
  },
};

async function page(entry) {
  const html = await read(entry + '.html');
  const js = html.match(/<script type="module" src="(.*?)"/)[1];
  const styles = await Promise.all(
    [...html.matchAll(/<link rel="stylesheet" href="(.*?)"/g)].map(([, file]) => read(file)),
  );
  const body = html.match(/<body(?:\s[^>]*)?>([\s\S]*?)<script type="module"/)[1];
  const bodyClass = html.match(/<body[^>]*class="([^"]*)"/)?.[1] || '';
  const built = await build({ ...settings, entryPoints: [js], plugins: [plugin] });
  return { body, bodyClass, css: styles.join('\n'), js: offlineText(built) };
}
const studio = await page('studio'),
  lab = await page('index');
lab.body=lab.body.replace(/<a id="sharedRobotDesign"[^>]*>[^<]*<\/a>/,'');
function embed(page) {
  return `document.querySelector('style').textContent=${JSON.stringify(page.css)};
    document.body.className=${JSON.stringify(page.bodyClass)};
    document.body.innerHTML=${JSON.stringify(page.body)};
    ${page.js}`;
}
const code = `
  const offlineWorkerURLs=Object.fromEntries(Object.entries(${JSON.stringify(Object.fromEntries(workerURLs))}).map(
    ([k,v])=>[k,URL.createObjectURL(new Blob([v],{type:'text/javascript'}))]));
  const showLab=()=>['#lab','#rf','#rf-link','#breadboard'].includes(location.hash);
  const startedLab=showLab();
  window.addEventListener('hashchange',()=>{if(showLab()!==startedLab)location.reload()});
  if(startedLab){
    ${embed(lab)}
  }else{
    ${embed(studio)}
  }
  window.addEventListener('click',event=>{
    const ref=event.target.closest('a')?.getAttribute('href');
    if(!event.defaultPrevented && (ref==='index.html'||ref?.startsWith('studio.html#'))){
      event.preventDefault();
      location.hash=ref==='index.html'?'lab':ref.split('#')[1];
    }
  });
`;
const html =
  '<!doctype html><!-- FluxBench standalone Lab/Studio distribution. Robotics and the Three.js bundle are not included. Third-party local tools are installed separately. -->\n<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Fluxbench · Offline</title><style></style><body><script type="module">' +
  code.replace(/<\/script/gi, '<\\/script') +
  '</script></body></html>';
await fs.writeFile(dest, html);
console.log('Built', dest, Buffer.byteLength(html), 'bytes');
