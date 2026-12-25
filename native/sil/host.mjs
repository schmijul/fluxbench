import { spawn } from "node:child_process";
import { mkdtemp, copyFile, rm } from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import { sandboxAvailable, sandboxInvocation } from "../sandbox.mjs";
import { fileURLToPath } from "node:url";
import { runProcess } from "./process.mjs";

const SIL_DIR = path.dirname(fileURLToPath(import.meta.url));

async function toolVersion(command, root, signal) {
  const invocation=sandboxInvocation(command, ["--version"], root);
  const result=await runProcess(invocation.command, invocation.args, {cwd:root,env:invocation.env,signal,timeoutMs:10000});
  if (result.code !== 0) throw Object.assign(new Error("Required SIL host tool unavailable in sandbox."), {code:"MISSING_HOST_TOOL"});
  return (result.stdout.trim() || result.stderr.trim()).split(/\r?\n/, 1)[0];
}

async function commandForHost(host, root, options) {
  const settings={FLUXBENCH_DEADLINE_US:String(host.deadlineUs), FLUXBENCH_POLL_US:String(host.pollUs)};
  if (host.language === "python") {
    const command=host.python ?? "python3";
    await copyFile(host.sourcePath,path.join(root,"host.py"));
    await copyFile(path.join(SIL_DIR,"python","fluxbench_gpio.py"),path.join(root,"fluxbench_gpio.py"));
    return {...sandboxInvocation(command,["/work/host.py"],root,root,{...settings,PYTHONDONTWRITEBYTECODE:"1",PYTHONPATH:"/work"}),tool:"python",toolVersion:await toolVersion(command,root,options.signal)};
  }
  if (host.language === "cpp") {
    const compiler=host.compiler ?? "g++";
    for (const name of ["fluxbench_gpio.cpp","fluxbench_gpio.hpp"]) await copyFile(path.join(SIL_DIR,"cpp",name),path.join(root,name));
    await copyFile(host.sourcePath,path.join(root,"host.cpp"));
    const invocation=sandboxInvocation(compiler,["-std=c++17","-O2","-Wall","-Wextra","-pedantic","-I","/work","/work/host.cpp","/work/fluxbench_gpio.cpp","-o","/work/gpio-reference-host"],root);
    const build=await runProcess(invocation.command, invocation.args,{cwd:root,env:invocation.env,signal:options.signal,timeoutMs:60000});
    if (build.code !== 0) throw Object.assign(new Error("Sandboxed C++ GPIO host compilation failed."),{code:"HOST_COMPILE_FAILED"});
    return {...sandboxInvocation(path.join(root,"gpio-reference-host"),[],root,root,settings),tool:"cpp",toolVersion:await toolVersion(compiler,root,options.signal)};
  }
  throw Object.assign(new Error("Unsupported host language."),{code:"UNSUPPORTED_HOST"});
}

export async function runReferenceHost(host, service, options) {
  if (!sandboxAvailable()) throw Object.assign(new Error("Unsupported: SIL reference host requires a working Linux namespace sandbox."),{code:"UNSUPPORTED_HOST"});
  const root=await mkdtemp(path.join(tmpdir(),"fluxbench-sil-host-"));
  try {
  const invocation=await commandForHost(host,root,options);
  return await new Promise((resolve, reject) => {
    const child = spawn(invocation.command, invocation.args, {
      cwd: root,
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
      else resolve({ code, signal, stderr: stderr ? "Host emitted diagnostics (content withheld)." : "", tool: invocation.tool, toolVersion: invocation.toolVersion });
    }));
  });
  } finally { await rm(root,{recursive:true,force:true}); }
}
