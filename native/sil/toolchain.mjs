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

// Until the pinned Arduino core and compiler can be staged without mounting
// the user's home or project tree, native firmware compilation is unsupported.
export async function compileUno() {
  throw Object.assign(new Error("Unsupported: native Uno firmware compilation requires sandboxed input and toolchain staging."), {code:"UNSUPPORTED_SANDBOX"});
}
