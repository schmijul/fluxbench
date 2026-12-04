import { mkdir, readdir, readFile } from "node:fs/promises";
import path from "node:path";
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

export async function inspectArduinoCli(command, manifest, options) {
  let versionResult;
  try {
    versionResult = await runProcess(command, ["version", "--format", "json"], options);
  } catch (error) {
    if (error?.code === "ENOENT") {
      throw Object.assign(new Error(`Pinned arduino-cli ${manifest.tools.arduinoCli} was not found on PATH.`), {
        code: "MISSING_ARDUINO_CLI",
      });
    }
    throw error;
  }
  if (versionResult.code !== 0) throw new Error(`arduino-cli version failed: ${versionResult.stderr.trim() || `exit ${versionResult.code}`}`);
  const installedCli = cliVersion(json(versionResult.stdout, "arduino-cli version"));
  if (installedCli !== manifest.tools.arduinoCli) {
    throw Object.assign(new Error(`arduino-cli ${installedCli ?? "unknown"} is installed; this backend pins ${manifest.tools.arduinoCli}.`), {
      code: "TOOL_VERSION_MISMATCH",
    });
  }

  const coreResult = await runProcess(command, ["core", "list", "--format", "json"], options);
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

export async function compileUno({ command = "arduino-cli", sketchPath, outDir, manifest, cwd, signal }) {
  await mkdir(outDir, { recursive: true });
  const tools = await inspectArduinoCli(command, manifest, { cwd, signal, timeoutMs: 10_000 });
  const result = await runProcess(command, [
    "compile",
    "--fqbn", manifest.board.fqbn,
    "--output-dir", outDir,
    "--warnings", "all",
    sketchPath,
  ], { cwd, signal, timeoutMs: 120_000, outputLimit: 2 * 1024 * 1024 });
  if (result.code !== 0) {
    throw Object.assign(new Error(`Arduino firmware compilation failed: ${result.stderr.trim() || result.stdout.trim() || `exit ${result.code}`}`), {
      code: "COMPILE_FAILED",
    });
  }
  const files = (await readdir(outDir)).filter((name) => name.endsWith(".hex") && !name.includes("with_bootloader"));
  if (files.length !== 1) {
    throw new Error(`Expected one compiled firmware HEX artifact, found ${files.length}.`);
  }
  const hexPath = path.join(outDir, files[0]);
  return { hexPath, hex: await readFile(hexPath, "utf8"), tools, stdout: result.stdout, stderr: result.stderr };
}
