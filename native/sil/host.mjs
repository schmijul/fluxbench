import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runProcess } from "./process.mjs";

const SIL_DIR = path.dirname(fileURLToPath(import.meta.url));

async function toolVersion(command, cwd, signal) {
  let result;
  try {
    result = await runProcess(command, ["--version"], { cwd, signal, timeoutMs: 10_000 });
  } catch (error) {
    if (error?.code === "ENOENT") {
      throw Object.assign(new Error(`Required SIL host tool ${command} was not found on PATH.`), { code: "MISSING_HOST_TOOL" });
    }
    throw error;
  }
  if (result.code !== 0) throw new Error(`Could not inspect host tool ${command}: ${result.stderr.trim() || `exit ${result.code}`}`);
  return (result.stdout.trim() || result.stderr.trim()).split(/\r?\n/, 1)[0];
}

async function commandForHost(host, outDir, options) {
  if (host.language === "python") {
    const command = host.python ?? "python3";
    return {
      command,
      args: [host.sourcePath],
      env: {
        ...process.env,
        PYTHONDONTWRITEBYTECODE: "1",
        PYTHONPATH: [path.join(SIL_DIR, "python"), process.env.PYTHONPATH].filter(Boolean).join(path.delimiter),
        FLUXBENCH_DEADLINE_US: String(host.deadlineUs),
        FLUXBENCH_POLL_US: String(host.pollUs),
      },
      tool: "python",
      toolVersion: await toolVersion(command, options.cwd, options.signal),
    };
  }
  if (host.language === "cpp") {
    await mkdir(outDir, { recursive: true });
    const binary = path.join(outDir, "gpio-reference-host");
    const compiler = host.compiler ?? "g++";
    const compilerVersion = await toolVersion(compiler, options.cwd, options.signal);
    const build = await runProcess(compiler, [
      "-std=c++17", "-O2", "-Wall", "-Wextra", "-pedantic",
      "-I", path.join(SIL_DIR, "cpp"),
      host.sourcePath,
      path.join(SIL_DIR, "cpp", "fluxbench_gpio.cpp"),
      "-o", binary,
    ], { cwd: options.cwd, signal: options.signal, timeoutMs: 60_000 });
    if (build.code !== 0) {
      throw Object.assign(new Error(`C++ GPIO host compilation failed: ${build.stderr.trim() || `exit ${build.code}`}`), {
        code: "HOST_COMPILE_FAILED",
      });
    }
    return {
      command: binary,
      args: [],
      env: {
        ...process.env,
        FLUXBENCH_DEADLINE_US: String(host.deadlineUs),
        FLUXBENCH_POLL_US: String(host.pollUs),
      },
      tool: "cpp",
      toolVersion: compilerVersion,
    };
  }
  throw Object.assign(new Error(`Unsupported host language ${host.language}.`), { code: "UNSUPPORTED_HOST" });
}

export async function runReferenceHost(host, service, options) {
  const invocation = await commandForHost(host, options.outDir, options);
  return new Promise((resolve, reject) => {
    const child = spawn(invocation.command, invocation.args, {
      cwd: options.cwd,
      env: invocation.env,
      shell: false,
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    let stdoutBuffer = "";
    let stderr = "";
    let protocolError = null;
    let settled = false;
    const finish = (callback) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", abort);
      callback();
    };
    const failProtocol = (error, request = null) => {
      protocolError ??= error;
      if (request?.id != null && child.stdin.writable) {
        child.stdin.write(`${JSON.stringify({ id: request.id, ok: false, error: { code: error.code ?? "GPIO_ERROR", message: error.message } })}\n`);
      }
    };
    const consume = (line) => {
      if (!line.trim()) return;
      let request;
      try { request = JSON.parse(line); } catch { failProtocol(Object.assign(new Error("Host emitted invalid JSON Lines data."), { code: "INVALID_JSONL" })); return; }
      try {
        const response = service.handle(request);
        child.stdin.write(`${JSON.stringify({ id: request.id, ok: true, ...response })}\n`);
      } catch (error) {
        failProtocol(error, request);
      }
    };
    child.stdout.on("data", (chunk) => {
      stdoutBuffer += chunk;
      if (stdoutBuffer.length > 1024 * 1024) {
        protocolError = Object.assign(new Error("Host protocol output exceeded 1 MiB."), { code: "HOST_OUTPUT_LIMIT" });
        child.kill("SIGKILL");
        return;
      }
      let newline;
      while ((newline = stdoutBuffer.indexOf("\n")) >= 0) {
        const line = stdoutBuffer.slice(0, newline);
        stdoutBuffer = stdoutBuffer.slice(newline + 1);
        consume(line);
      }
    });
    child.stderr.on("data", (chunk) => { stderr = (stderr + chunk).slice(-1024 * 1024); });
    const abort = () => {
      child.kill("SIGKILL");
      finish(() => reject(Object.assign(new Error("SIL host was cancelled."), { code: "ABORTED" })));
    };
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      finish(() => reject(Object.assign(new Error("SIL host exceeded its wall-clock timeout."), { code: "HOST_TIMEOUT" })));
    }, options.timeoutMs ?? 15_000);
    if (options.signal?.aborted) return abort();
    options.signal?.addEventListener("abort", abort, { once: true });
    child.on("error", (error) => finish(() => reject(error)));
    child.on("close", (code, signal) => finish(() => {
      if (stdoutBuffer.trim()) consume(stdoutBuffer);
      if (protocolError) reject(protocolError);
      else resolve({ code, signal, stderr, tool: invocation.tool, toolVersion: invocation.toolVersion });
    }));
  });
}
