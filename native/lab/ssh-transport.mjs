import { spawn } from "node:child_process";

const MAX_OUTPUT = 4 * 1024 * 1024;

function safeAlias(value) {
  return typeof value === "string" && /^[A-Za-z0-9._-]+$/.test(value);
}

function safeCommand(value) {
  return typeof value === "string" && /^\/[A-Za-z0-9._/+:-]+$/.test(value);
}

/**
 * One SSH process represents one atomic worker job. The remote worker is
 * responsible for its lock, recovery and release on normal exit, signal or
 * connection loss; see docs/fpga-lab.md.
 */
export class SshLabTransport {
  constructor(config = {}) {
    if (!safeAlias(config.sshAlias)) throw new Error("The operator SSH alias is invalid.");
    const workerCommand = config.workerCommand || "/usr/local/bin/fluxbench-lab-worker";
    if (!safeCommand(workerCommand)) throw new Error("The operator worker command must be an absolute path without shell syntax.");
    this.mode = "physical";
    this.sshAlias = config.sshAlias;
    this.sshPath = config.sshPath || "ssh";
    this.workerCommand = workerCommand;
    this.connectTimeoutSeconds = Number.isSafeInteger(config.connectTimeoutSeconds)
      ? Math.max(1, Math.min(60, config.connectTimeoutSeconds))
      : 10;
  }

  runJob(request, { signal, onEvent } = {}) {
    return new Promise((resolve) => {
      const args = [
        "-T",
        "-o", "BatchMode=yes",
        "-o", `ConnectTimeout=${this.connectTimeoutSeconds}`,
        "--",
        this.sshAlias,
        this.workerCommand,
        "--protocol", "1",
      ];
      let child;
      let stdout = "";
      let stderr = "";
      let settled = false;
      let aborted = false;
      let inputError;
      const finish = (result) => {
        if (settled) return;
        settled = true;
        signal?.removeEventListener("abort", abort);
        resolve(result);
      };
      const abort = () => {
        aborted = true;
        child?.kill("SIGTERM");
        const timer = setTimeout(() => child?.kill("SIGKILL"), 1_000);
        timer.unref();
      };

      if (signal?.aborted) {
        finish({ status: "error", interrupted: true, diagnostics: ["Physical lab job was interrupted before contacting the worker."] });
        return;
      }

      try {
        child = spawn(this.sshPath, args, { stdio: ["pipe", "pipe", "pipe"], shell: false });
      } catch (error) {
        finish({ status: "error", diagnostics: [error.message] });
        return;
      }
      child.stdout.on("data", (chunk) => {
        if (stdout.length < MAX_OUTPUT) stdout += chunk.toString("utf8", 0, MAX_OUTPUT - stdout.length);
      });
      child.stderr.on("data", (chunk) => {
        if (stderr.length < MAX_OUTPUT) stderr += chunk.toString("utf8", 0, MAX_OUTPUT - stderr.length);
      });
      child.stdin.on("error", (error) => { inputError = error; });
      child.on("error", (error) => finish({ status: "error", diagnostics: [`Could not start SSH transport: ${error.message}`] }));
      child.on("close", (code) => {
        const events = [];
        let final = null;
        for (const line of stdout.split(/\r?\n/).filter(Boolean)) {
          try {
            const message = JSON.parse(line);
            if (message.protocol !== 1 || message.jobId !== request.jobId) continue;
            if (message.type === "event") {
              events.push(message);
              onEvent?.(message);
            } else if (message.type === "result") final = message;
          } catch {
            // Non-JSON worker output cannot become evidence.
          }
        }
        if (aborted) {
          finish({ status: "error", interrupted: true, diagnostics: ["Physical lab job was interrupted; the worker must recover on connection loss."], events });
        } else if (!final) {
          finish({ status: "error", diagnostics: [`Lab worker returned no valid final result (SSH exit ${code}).`, inputError?.message, stderr.trim()].filter(Boolean), events });
        } else if (final.status === "completed" && (code !== 0 || inputError)) {
          finish({ status: "error", diagnostics: [`Lab worker completion could not be verified (SSH exit ${code}).`, inputError?.message, stderr.trim()].filter(Boolean), events });
        } else {
          const diagnostics = Array.isArray(final.diagnostics) ? final.diagnostics : [];
          finish({ ...final, events, diagnostics: [...diagnostics, ...(stderr.trim() ? [stderr.trim()] : [])] });
        }
      });
      signal?.addEventListener("abort", abort, { once: true });
      if (signal?.aborted) abort();
      else child.stdin.end(`${JSON.stringify(request)}\n`);
    });
  }
}
