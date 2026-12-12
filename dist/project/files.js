import { MAX_PROJECT_BYTES, parseProject, serializeProject } from './codec.js';
import { wiringSvg, wiringCsv } from '../export/wiring.js';

function download(text, filename, mimeType) {
  const url = URL.createObjectURL(new Blob([text], { type: mimeType }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 3000);
}

function filenameFor(project) {
  return project.name?.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'fluxbench';
}

export function mountProjectFiles({ getProject, hasUnsavedChanges, openProject }) {
  const byId = id => document.getElementById(id);
  const dialog = byId('projectDialog');
  const picker = byId('projectFile');
  const status = byId('projectFileStatus');
  const announce = message => { status.textContent = message; };
  const sourceNotice = project => project.rfReplay?.source === 'external-sc16'
    ? ' The SC16 file is not included. Keep the original and reselect it under I/Q source when reopening.'
    : '';

  byId('projectMenu').onclick = () => {
    announce(sourceNotice(getProject()).trim());
    dialog.showModal();
  };
  byId('dismissProject').onclick = () => dialog.close();
  byId('importProject').onclick = () => picker.click();

  picker.onchange = async () => {
    const file = picker.files[0];
    picker.value = '';
    if (!file) return;
    try {
      if (file.size > MAX_PROJECT_BYTES) throw new Error('Project exceeds the 5 MB limit.');
      const project = parseProject(await file.text());
      if (hasUnsavedChanges() && !window.confirm('Replace the current unsaved project?')) return;
      openProject(project);
      dialog.close();
      byId('footstatus').textContent = 'Opened ' + project.name;
    } catch (error) {
      announce('Could not open project. ' + error.message);
    }
  };

  function bindExport(id, encode, suffix, mimeType, notice = () => '') {
    byId(id).onclick = () => {
      try {
        const project = getProject();
        const filename = filenameFor(project) + suffix;
        download(encode(project), filename, mimeType);
        announce('Downloaded ' + filename + '.' + notice(project));
      } catch (error) {
        announce('Could not export. ' + error.message);
      }
    };
  }
  bindExport('exportProject', serializeProject, '.fluxbench.json', 'application/json', sourceNotice);
  bindExport('exportWiringSvg', wiringSvg, '-wiring.svg', 'image/svg+xml');
  bindExport('exportCableCsv', wiringCsv, '-cables.csv', 'text/csv');
}
