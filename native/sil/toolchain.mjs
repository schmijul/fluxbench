import path from "node:path";
import { homedir, tmpdir } from "node:os";
import { constants } from "node:fs";
import { access, copyFile, lstat, mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { arduinoInvocation, sandboxAvailable } from "../sandbox.mjs";
import { parseIntelHex } from "./intel-hex.mjs";
import { runProcess } from "./process.mjs";

function json(text, label) {
  try { return JSON.parse(text); } catch { throw new Error(`${label} did not return valid JSON.`); }
}

function cliVersion(value) {
  return value?.VersionString ?? value?.version ?? value?.Version ?? null;
}

function coreEntries(value) {
  if (Array.isArray(value)) return value;
  if (Array.isArray(value?.platforms)) return value.platforms;
  if (Array.isArray(value?.installed_platforms)) return value.installed_platforms;
  return [];
}

function coreVersion(entry) {
  return entry?.installed_version ?? entry?.installed ?? entry?.version ?? entry?.Version ?? entry?.release?.version ?? null;
}

function coreId(entry) {
  return entry?.id ?? entry?.ID ?? entry?.name ?? entry?.platform?.id ?? null;
}

async function inspectArduinoCli(invoke, manifest) {
  const versionResult = await invoke(["version", "--format", "json"]);
  if (versionResult.code !== 0) throw new Error(`arduino-cli version failed: ${versionResult.stderr.trim() || `exit ${versionResult.code}`}`);
  const installedCli = cliVersion(json(versionResult.stdout, "arduino-cli version"));
  if (installedCli !== manifest.tools.arduinoCli) {
    throw Object.assign(new Error(`arduino-cli ${installedCli ?? "unknown"} is installed; this backend pins ${manifest.tools.arduinoCli}.`), {
      code: "TOOL_VERSION_MISMATCH",
    });
  }

  const coreResult = await invoke(["core", "list", "--format", "json"]);
  if (coreResult.code !== 0) throw new Error(`arduino-cli core list failed: ${coreResult.stderr.trim() || `exit ${coreResult.code}`}`);
  const expected = manifest.board.core.split("@");
  const entry = coreEntries(json(coreResult.stdout, "arduino-cli core list"))
    .find((candidate) => coreId(candidate) === expected[0]);
  if (!entry || coreVersion(entry) !== expected[1]) {
    throw Object.assign(new Error(`Arduino core ${manifest.board.core} is required and was not found.`), {
      code: "MISSING_ARDUINO_CORE",
    });
  }
  return { arduinoCli: installedCli, arduinoCore: `${expected[0]}@${coreVersion(entry)}` };
}

async function locateCli(command) {
  const candidates = path.isAbsolute(command) ? [command] :
    (process.env.PATH ?? "").split(path.delimiter).filter(path.isAbsolute).map(dir => path.join(dir, command));
  for (const candidate of candidates) {
    try {
      await access(candidate, constants.X_OK);
      const file = await realpath(candidate);
      if ((await lstat(file)).isFile()) return file;
    } catch (e) {
      if (!["ENOENT", "EACCES", "ENOTDIR"].includes(e.code)) throw e;
    }
  }
  throw Object.assign(new Error("Arduino CLI was not found on PATH."), {code:"MISSING_ARDUINO_CLI"});
}

async function stageSketch(sketchPath, root) {
  const details = await lstat(sketchPath);
  const name = details.isDirectory() ? path.basename(sketchPath) : path.basename(sketchPath, ".ino");
  if (!/^[\w-]+$/.test(name)) throw new Error("Unsupported Arduino sketch name.");
  const sketch = path.join(root, name);
  let entries = 0, bytes = 0;
  async function stage(src, dest) {
    const info = await lstat(src);
    if (++entries > 512 || (bytes += info.size) > 8 * 1024 * 1024) throw new Error("Sketch staging limit exceeded.");
    if (info.isSymbolicLink()) throw new Error("Sketch cannot contain a symbolic link.");
    if (info.isDirectory()) {
      await mkdir(dest);
      for (const file of await readdir(src)) await stage(path.join(src, file), path.join(dest, file));
    } else if (info.isFile() && /\.(ino|pde|c|h|cpp|hpp|hh|cc|s|inc|tpp)$/i.test(src)) {
      await copyFile(src, dest, constants.COPYFILE_EXCL);
    } else if (!info.isFile()) throw new Error("Expected regular sketch sources.");
  }
  if (details.isDirectory()) await stage(sketchPath, sketch);
  else {
    await mkdir(sketch);
    await stage(sketchPath, path.join(sketch, name + ".ino"));
  }
  await access(path.join(sketch, name + ".ino"));
  return name;
}

export async function compileUno({ command = process.env.FLUXBENCH_ARDUINO_CLI || "arduino-cli",
  sketchPath, outDir, manifest, signal }) {
  if (!sketchPath || !outDir || !manifest || !sandboxAvailable()) {
    throw Object.assign(new Error("Unsupported: Uno compilation requires a working sandbox and staged inputs."), {code:"UNSUPPORTED_SANDBOX"});
  }
  const cli = await locateCli(command);
  const data = await realpath(process.env.ARDUINO_DIRECTORIES_DATA || path.join(homedir(), ".arduino15"))
    .catch(() => { throw Object.assign(new Error("Install the pinned Arduino AVR core."), {code:"MISSING_ARDUINO_CORE"}); });
  const root = await mkdtemp(path.join(tmpdir(), "flux-uno-build-"));
  try {
    const invoke = (args, timeoutMs = 15000) => {
      const job = arduinoInvocation(cli, data, root, args);
      return runProcess(job.command, job.args, {cwd:root, env:job.env, signal, timeoutMs});
    };
    const tools = await inspectArduinoCli(invoke, manifest);
    const name = await stageSketch(sketchPath, root);
    const result = await invoke(["compile", "--fqbn", manifest.board.fqbn, "--jobs", "1",
      "--output-dir", "/work/output", "--warnings", "all", "/work/" + name], 120000);
    if (result.code !== 0) {
      throw Object.assign(new Error("Arduino firmware compilation failed: " +
        (result.stderr.trim() || result.stdout.trim() || result.signal || result.code)), {code:"COMPILE_FAILED"});
    }
    const artifact = path.join(root, "output", name + ".ino.hex");
    const info = await lstat(artifact);
    if (!info.isFile() || info.size > 256 * 1024 || await realpath(artifact) !== artifact) {
      throw new Error("Unsupported Arduino output artifact.");
    }
    const hex = await readFile(artifact, "utf8");
    parseIntelHex(hex);
    await mkdir(outDir, {recursive:true});
    const hexPath = path.join(outDir, path.basename(artifact));
    await writeFile(hexPath, hex, {flag:"wx", mode:0o600});
    return {hexPath, hex, tools};
  } finally {
    await rm(root, {recursive:true, force:true});
  }
}
