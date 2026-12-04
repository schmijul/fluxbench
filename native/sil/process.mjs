import { spawn } from "node:child_process";

export function runProcess(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: options.cwd,
      env: options.env,
      shell: false,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    let stdout = "";
    let stderr = "";
    let settled = false;
    const limit = options.outputLimit ?? 1024 * 1024;
    const append = (current, chunk) => (current + chunk).slice(-limit);
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => { stdout = append(stdout, chunk); });
    child.stderr.on("data", (chunk) => { stderr = append(stderr, chunk); });

    const finish = (callback) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", abort);
      callback();
    };
    const abort = () => {
      child.kill("SIGKILL");
      finish(() => reject(Object.assign(new Error("SIL process was cancelled."), { code: "ABORTED" })));
    };
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      finish(() => reject(Object.assign(new Error(`Process timed out: ${command}.`), { code: "PROCESS_TIMEOUT" })));
    }, options.timeoutMs ?? 30_000);
    if (options.signal?.aborted) return abort();
    options.signal?.addEventListener("abort", abort, { once: true });

    child.on("error", (error) => finish(() => reject(error)));
    child.on("close", (code, signal) => finish(() => resolve({ code, signal, stdout, stderr })));
  });
}
