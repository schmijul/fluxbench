import { parseProject, serializeProject } from '../dist/project/codec.js';
import { runFpgaProject } from './fpga.mjs';
import { digest, provenance, loadWorkspaceProject } from './workspace.mjs';
import { failure, writeReport } from './reports.mjs';

function sameInputs(before, after) {
  return before.length === after.length && before.every((input, index) =>
    input.path === after[index].path && input.sha256 === after[index].sha256);
}

export async function executeProject({ workspace, relativePath, backend, outDir, signal, labConfig, trustedSourceSha256 }) {
  let projectText, sourceFiles = [], report, projectName;
  try {
    const file = await loadWorkspaceProject(workspace, relativePath);
    sourceFiles = [{ path: file.reference, bytes: file.fileSize, sha256: file.fileSha256 }];
    const project = parseProject(file.text);
    projectText = serializeProject(project);
    projectName = project.name;
    sourceFiles = await provenance(project, workspace, file.file, backend);
    if (!sourceFiles.some(input => input.path === file.reference && input.sha256 === file.fileSha256)) {
      throw new Error('The project changed while being read. Save it and rerun.');
    }
    const context = { workspace, projectPath: file.file, outDir, signal, trustedSourceSha256 };
    if (backend === 'fpga') report = await runFpgaProject(project, context);
    else if (backend === 'sil') report = await (await import('../native/sil/run.mjs')).runSil(project, context);
    else report = await (await import('../native/lab/run.mjs')).runLab(project, { ...context, labConfig });
    if (signal?.aborted) {
      report.status = 'error';
      report.diagnostics = [...report.diagnostics, signal.reason?.message ?? 'Run cancelled.'];
    }
    try {
      if (!sameInputs(sourceFiles, await provenance(project, workspace, file.file, backend))) {
        throw new Error('The input digest changed.');
      }
    } catch (error) {
      report = {
        ...report, executionStatus: report.status, status: 'error',
        diagnostics: [...report.diagnostics, 'Inputs changed or became unreadable during the run. ' + error.message],
      };
    }
  } catch (error) {
    report = failure(backend, error.message);
  }
  report = {
    ...report, projectName,
    provenance: {
      ...report.provenance,
      projectSha256: projectText && digest(projectText),
      files: sourceFiles,
      tools: { node: process.version, ...report.tools, ...report.provenance?.tools },
    },
  };
  await writeReport(outDir, report, projectText);
  return report;
}
