import { randomUUID, createHash } from "node:crypto";
import { mkdir, readFile, readdir, realpath, stat, writeFile } from "node:fs/promises";
import path from "node:path";

import { FixtureLabTransport } from "./fixture-transport.mjs";
import { SshLabTransport } from "./ssh-transport.mjs";
import { compareUhdVersion, MINIMUM_UHD_VERSION } from "./uhd-version.mjs";

const REQUIRED_PRODUCT = "B206mini-i";
const DEFAULT_TIMEOUT_MS = 5 * 60_000;
const MAX_TIMEOUT_MS = 30 * 60_000;
const MAX_CAPTURE_BYTES = 2 * 1024 * 1024;

function reportBase(project, projectPath) {
  return {
    version: 1,
    backend: "lab",
    status: "error",
    project: {
      name: typeof project?.name === "string" ? project.name : "Unnamed project",
      path: projectPath || null,
    },
    timeUnit: "worker-events",
    diagnostics: [],
    checks: [],
    firstMismatch: null,
    trace: [],
    assets: [],
    artifacts: [],
    physicalEvidence: "pending",
  };
}

function sha256(data) {
  return createHash("sha256").update(data).digest("hex");
}

function isSha256(value) {
  return typeof value === "string" && /^[a-f0-9]{64}$/i.test(value);
}

function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function inside(root, candidate) {
  const relative = path.relative(root, candidate);
  return relative === "" || (!relative.startsWith(`..${path.sep}`) && relative !== "..");
}

function workspacePath(workspace, reference, label) {
  if (typeof reference !== "string" || reference.length === 0 || path.isAbsolute(reference)) {
    throw new Error(`${label} must be a non-empty workspace-relative path.`);
  }
  const resolved = path.resolve(workspace, reference);
  if (!inside(workspace, resolved)) throw new Error(`${label} escapes the workspace.`);
  return resolved;
}

async function fileHash(filePath) {
  return sha256(await readFile(filePath));
}

async function assetHash(assetPath, workspace) {
  const info = await stat(assetPath);
  if (info.isFile()) return fileHash(assetPath);
  if (!info.isDirectory()) throw new Error("Only regular files and directories can be lab inputs.");
  const entries = [];
  async function walk(directory) {
    const children = await readdir(directory, { withFileTypes: true });
    children.sort((a, b) => a.name.localeCompare(b.name));
    for (const child of children) {
      const absolute = path.join(directory, child.name);
      if (child.isSymbolicLink()) throw new Error(`Lab input contains a symbolic link: ${path.relative(workspace, absolute)}`);
      if (child.isDirectory()) await walk(absolute);
      else if (child.isFile()) entries.push([path.relative(assetPath, absolute), await fileHash(absolute)]);
      else throw new Error(`Lab input contains an unsupported entry: ${path.relative(workspace, absolute)}`);
    }
  }
  await walk(assetPath);
  return sha256(JSON.stringify(entries));
}

async function canonicalAssetPath(workspace, reference, role) {
  const absolute = workspacePath(workspace, reference, role);
  const canonical = await realpath(absolute);
  if (!inside(workspace, canonical)) throw new Error(`${role} resolves outside the workspace: ${reference}`);
  return canonical;
}

async function hashedAsset(workspace, reference, role) {
  const canonical = await canonicalAssetPath(workspace, reference, role);
  return { role, path: reference, sha256: await assetHash(canonical, workspace), absolute: canonical };
}

async function parseJsonAsset(workspace, reference, role) {
  const absolute = await canonicalAssetPath(workspace, reference, role);
  if (!(await stat(absolute)).isFile()) throw new Error(`${role} must be a regular file.`);
  const bytes = await readFile(absolute);
  let value;
  try {
    value = JSON.parse(bytes.toString("utf8"));
  } catch (error) {
    throw new Error(`${role} is not valid JSON: ${error.message}`);
  }
  const asset = { role, path: reference, sha256: sha256(bytes), absolute };
  return { asset, value };
}

function validateManifest(manifest) {
  if (manifest?.format !== "fluxbench-fpga-image-manifest" || manifest?.version !== 1) {
    throw new Error("The image manifest is not a fluxbench-fpga-image-manifest v1 document.");
  }
  if (manifest?.target?.product !== REQUIRED_PRODUCT) {
    throw new Error(`The image manifest target must be exactly ${REQUIRED_PRODUCT}.`);
  }
  if (typeof manifest?.target?.identifier !== "string" || !manifest.target.identifier) {
    throw new Error("The image manifest has no target identifier.");
  }
  if (!isSha256(manifest?.artifact?.sha256) || typeof manifest?.artifact?.path !== "string") {
    throw new Error("The image manifest must identify a workspace-relative image path and SHA-256 digest.");
  }
  if (typeof manifest?.source?.revision !== "string" || !manifest.source.revision || !isSha256(manifest?.source?.contentFingerprint)) {
    throw new Error("The image manifest lacks source revision/content fingerprint linkage.");
  }
  if (typeof manifest?.testInterface?.id !== "string" || !manifest.testInterface.id) {
    throw new Error("The image manifest has no declared test interface.");
  }
}

function validateAcceptance(acceptance) {
  if (acceptance?.format !== "fluxbench-rf-loopback-acceptance" || acceptance?.version !== 1) {
    throw new Error("The acceptance file is not a fluxbench-rf-loopback-acceptance v1 document.");
  }
  if (typeof acceptance.interfaceId !== "string" || !acceptance.interfaceId) {
    throw new Error("The acceptance file has no interfaceId.");
  }
  const alignment = acceptance.alignment;
  if (!isObject(alignment) || !Number.isFinite(alignment.minScore) || !Number.isSafeInteger(alignment.minOffsetSamples) || !Number.isSafeInteger(alignment.maxOffsetSamples) || alignment.minOffsetSamples > alignment.maxOffsetSamples) {
    throw new Error("The acceptance alignment bounds are invalid.");
  }
  if (!Number.isSafeInteger(acceptance.maxLostSamples) || acceptance.maxLostSamples < 0) {
    throw new Error("The acceptance maxLostSamples value is invalid.");
  }
  if (!Array.isArray(acceptance.metrics) || acceptance.metrics.length === 0) {
    throw new Error("The acceptance file must declare at least one pre-commissioned metric range.");
  }
  const ids = new Set();
  for (const metric of acceptance.metrics) {
    if (typeof metric?.id !== "string" || !metric.id || ids.has(metric.id)) throw new Error("Acceptance metric IDs must be unique non-empty strings.");
    ids.add(metric.id);
    if (typeof metric.key !== "string" || !/^[A-Za-z0-9._-]+$/.test(metric.key)) throw new Error(`Acceptance metric ${metric.id} has an invalid key.`);
    if (!Number.isFinite(metric.min) || !Number.isFinite(metric.max) || metric.min > metric.max) throw new Error(`Acceptance metric ${metric.id} has invalid bounds.`);
  }
}

function validateProfile(profile) {
  if (profile?.format !== "fluxbench-lab-profile" || profile?.version !== 1) {
    throw new Error("The operator profile is not a fluxbench-lab-profile v1 document.");
  }
  if (profile?.device?.product !== REQUIRED_PRODUCT) throw new Error(`The operator profile must select exactly ${REQUIRED_PRODUCT}.`);
  if (typeof profile?.device?.serial !== "string" || !profile.device.serial) throw new Error("The operator profile must select one device serial number.");
  if (typeof profile?.device?.target !== "string" || !profile.device.target) throw new Error("The operator profile must name the device target.");
  if (compareUhdVersion(profile?.uhd?.minimumVersion, MINIMUM_UHD_VERSION) < 0) {
    throw new Error(`The operator profile must require UHD ${MINIMUM_UHD_VERSION} or newer.`);
  }
  if (typeof profile?.artifact?.remoteAssetId !== "string" || !profile.artifact.remoteAssetId) {
    throw new Error("The operator profile must map the image digest to a remote asset ID.");
  }
  if (!isObject(profile.loopback) || profile.loopback.approved !== true) {
    throw new Error("The operator profile must contain an approved attenuated-loopback configuration.");
  }
  if (typeof profile.loopback.profileId !== "string" || !profile.loopback.profileId) {
    throw new Error("The operator profile must select a commissioned loopback profile ID.");
  }
  for (const key of ["attenuationDb", "txGainDb", "rxGainDb", "centerFrequencyHz", "sampleRateHz"]) {
    if (!Number.isFinite(profile.loopback[key])) throw new Error(`The operator loopback ${key} value must be finite.`);
  }
}

function boundedTimeout(value) {
  if (value == null) return DEFAULT_TIMEOUT_MS;
  if (!Number.isSafeInteger(value) || value < 1_000 || value > MAX_TIMEOUT_MS) {
    throw new Error(`Lab timeout must be between 1000 and ${MAX_TIMEOUT_MS} ms.`);
  }
  return value;
}

function makeCheck(id, label, expected, actual, passed) {
  return { id, label, expected, actual, passed: Boolean(passed) };
}

function captureChecks(response, acceptance, manifest, profile, events, artifacts) {
  const capture = response.capture;
  const releaseObserved = events.some((event) => event.stage === "released") || response?.reservation?.released === true;
  const checks = [
    makeCheck(
      "device-identity",
      "Exact reserved device identity",
      { product: profile.device.product, serial: profile.device.serial, target: profile.device.target },
      response.identity ? { product: response.identity.product, serial: response.identity.serial, target: response.identity.target } : null,
      response?.identity?.product === profile.device.product && response?.identity?.serial === profile.device.serial && response?.identity?.target === profile.device.target,
    ),
    makeCheck(
      "uhd-version",
      "Worker UHD version",
      `>= ${profile.uhd.minimumVersion}`,
      response?.identity?.uhdVersion ?? null,
      Boolean(response?.identity?.uhdVersion && compareUhdVersion(response.identity.uhdVersion, profile.uhd.minimumVersion) >= 0),
    ),
    makeCheck(
      "image-sha256",
      "Loaded FPGA image identity",
      manifest.artifact.sha256,
      response?.artifact?.sha256 ?? null,
      response?.artifact?.sha256 === manifest.artifact.sha256,
    ),
    makeCheck(
      "loader-evidence",
      "Candidate loader output has SHA-256 identity",
      "SHA-256",
      response?.artifact?.loaderEvidenceSha256 ?? null,
      isSha256(response?.artifact?.loaderEvidenceSha256),
    ),
    makeCheck("reservation-acquired", "Exclusive device reservation", true, response?.reservation?.acquired ?? null, response?.reservation?.acquired === true),
    makeCheck("device-released", "Device reservation released", true, releaseObserved, releaseObserved),
    makeCheck("known-configuration-restored", "Known configuration restored", true, response?.cleanup?.restored ?? null, response?.cleanup?.restored === true),
    makeCheck(
      "recovery-evidence",
      "Recovery loader output has SHA-256 identity",
      "SHA-256",
      response?.cleanup?.loaderEvidenceSha256 ?? null,
      isSha256(response?.cleanup?.loaderEvidenceSha256),
    ),
  ];

  checks.push(makeCheck(
    "capture-present",
    "Loopback capture present",
    true,
    Boolean(capture),
    Boolean(capture),
  ));
  if (!capture) return checks;

  checks.push(makeCheck(
    "alignment-score",
    "Capture alignment score",
    `>= ${acceptance.alignment.minScore}`,
    capture?.alignment?.score ?? null,
    Number.isFinite(capture?.alignment?.score) && capture.alignment.score >= acceptance.alignment.minScore,
  ));
  checks.push(makeCheck(
    "alignment-offset",
    "Capture alignment offset",
    { min: acceptance.alignment.minOffsetSamples, max: acceptance.alignment.maxOffsetSamples },
    capture?.alignment?.offsetSamples ?? null,
    Number.isSafeInteger(capture?.alignment?.offsetSamples) &&
      capture.alignment.offsetSamples >= acceptance.alignment.minOffsetSamples &&
      capture.alignment.offsetSamples <= acceptance.alignment.maxOffsetSamples,
  ));
  checks.push(makeCheck(
    "lost-samples",
    "Lost samples",
    `<= ${acceptance.maxLostSamples}`,
    capture.lostSamples ?? null,
    Number.isSafeInteger(capture.lostSamples) && capture.lostSamples >= 0 && capture.lostSamples <= acceptance.maxLostSamples,
  ));

  for (const metric of acceptance.metrics) {
    const actual = capture?.metrics?.[metric.key];
    checks.push(makeCheck(
      `metric-${metric.id}`,
      metric.label || metric.id,
      { min: metric.min, max: metric.max, unit: metric.unit || null },
      actual ?? null,
      Number.isFinite(actual) && actual >= metric.min && actual <= metric.max,
    ));
  }

  const captureAssets = Array.isArray(capture.assets) ? capture.assets : [];
  checks.push(makeCheck(
    "capture-assets",
    "Capture assets are hash-verified and locally materialized",
    "at least one bounded, hashed capture artifact",
    artifacts.map((artifact) => ({ role: artifact.role, sha256: artifact.sha256, bytes: artifact.bytes })),
    captureAssets.length > 0 &&
      artifacts.length === captureAssets.length &&
      captureAssets.every((asset) => artifacts.some((artifact) => artifact.sourceId === asset.id && artifact.sha256 === asset.sha256)),
  ));
  return checks;
}

function validBase64(value) {
  return typeof value === "string" && /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value);
}

async function materializeCaptureAssets(capture, outDir) {
  if (!capture || !Array.isArray(capture.assets)) return [];
  if (typeof outDir !== "string") throw new Error("Lab capture output requires an operator-selected run directory.");
  const directory = path.join(outDir, "lab-capture");
  await mkdir(directory, { recursive: true });
  const artifacts = [];
  const ids = new Set();
  let totalBytes = 0;
  for (const asset of capture.assets) {
    if (typeof asset?.id !== "string" || !/^[A-Za-z0-9._-]+$/.test(asset.id) || ids.has(asset.id) || !isSha256(asset.sha256)) {
      throw new Error("Lab capture assets require unique safe IDs and SHA-256 digests.");
    }
    if (!validBase64(asset.dataBase64)) throw new Error(`Lab capture asset ${asset.id} has no valid authenticated payload.`);
    const data = Buffer.from(asset.dataBase64, "base64");
    totalBytes += data.length;
    if (totalBytes > MAX_CAPTURE_BYTES) throw new Error(`Lab capture assets exceed the ${MAX_CAPTURE_BYTES}-byte local limit.`);
    if (data.length === 0 || data.length !== asset.bytes || sha256(data) !== asset.sha256) throw new Error(`Lab capture asset ${asset.id} is empty or does not match its declared bytes and SHA-256.`);
    const filename = typeof asset.filename === "string" && /^[A-Za-z0-9._-]+$/.test(asset.filename)
      ? `${asset.id}-${asset.filename}`
      : `${asset.id}.bin`;
    const output = path.join(directory, filename);
    await writeFile(output, data, { flag: "wx" });
    ids.add(asset.id);
    artifacts.push({
      role: "lab-capture",
      sourceId: asset.id,
      path: path.relative(outDir, output),
      mediaType: typeof asset.mediaType === "string" ? asset.mediaType : "application/octet-stream",
      bytes: data.length,
      sha256: asset.sha256,
    });
  }
  return artifacts;
}

async function operatorProfile(workspace, labConfig) {
  if (typeof labConfig.profilePath === "string") return parseJsonAsset(workspace, labConfig.profilePath, "operator-profile");
  if (isObject(labConfig.profile)) {
    const serialized = JSON.stringify(labConfig.profile);
    return {
      value: structuredClone(labConfig.profile),
      asset: { role: "operator-profile", path: null, sha256: sha256(serialized), absolute: null },
    };
  }
  throw new Error("The local operator must provide labConfig.profilePath or labConfig.profile.");
}

function unavailable(report, message) {
  report.status = "unavailable";
  report.diagnostics.push(message);
  return report;
}

export async function runLab(project, ctx = {}) {
  const workspace = path.resolve(ctx.workspace || ".");
  const projectPath = ctx.projectPath
    ? (path.isAbsolute(ctx.projectPath) ? ctx.projectPath : path.resolve(workspace, ctx.projectPath))
    : null;
  const report = reportBase(project, projectPath ? path.relative(workspace, projectPath) : null);
  const config = project?.backends?.lab;
  if (!config) return unavailable(report, "This project does not define backends.lab.");
  const labConfig = ctx.labConfig;
  if (!isObject(labConfig) || labConfig.enabled !== true) {
    return unavailable(report, "No lab was enabled by the local operator; physical evidence remains pending.");
  }

  try {
    ctx.signal?.throwIfAborted();
    const timeoutMs = boundedTimeout(labConfig.timeoutMs);
    if (labConfig.fixturePath !== undefined && (labConfig.transport || labConfig.sshAlias)) {
      throw new Error("Select the lab fixture or an explicit lab transport.");
    }
    if (!Array.isArray(config.inputs)) throw new Error("backends.lab.inputs must be an array of workspace-relative provenance inputs.");
    const manifestReference = config.imageManifest || labConfig.imageManifest;
    const acceptanceReference = config.acceptance || labConfig.acceptance;
    if (typeof manifestReference !== "string") throw new Error("An image manifest path is required in backends.lab or labConfig.");
    if (typeof acceptanceReference !== "string") throw new Error("An acceptance path is required in backends.lab or labConfig.");

    const [manifestAsset, acceptanceAsset, profileAsset, fixtureAsset] = await Promise.all([
      parseJsonAsset(workspace, manifestReference, "image-manifest"),
      parseJsonAsset(workspace, acceptanceReference, "loopback-acceptance"),
      operatorProfile(workspace, labConfig),
      labConfig.fixturePath === undefined ? null : parseJsonAsset(workspace, labConfig.fixturePath, "lab-fixture"),
    ]);
    const manifest = manifestAsset.value;
    const acceptance = acceptanceAsset.value;
    const profile = profileAsset.value;
    validateManifest(manifest);
    validateAcceptance(acceptance);
    validateProfile(profile);

    if (config.imageManifest && !config.inputs.includes(config.imageManifest)) throw new Error("The image manifest is missing from backends.lab.inputs.");
    if (config.acceptance && !config.inputs.includes(config.acceptance)) throw new Error("The acceptance file is missing from backends.lab.inputs.");
    if (config.testInterface !== manifest.testInterface.id || acceptance.interfaceId !== manifest.testInterface.id) {
      throw new Error("Project, image manifest and acceptance file do not name the same test interface.");
    }
    if (profile.device.target !== manifest.target.identifier) throw new Error("Operator device target does not match the image manifest target.");

    const imageAsset = await hashedAsset(workspace, manifest.artifact.path, "fpga-image");
    if (imageAsset.sha256 !== manifest.artifact.sha256) throw new Error("Local FPGA image hash does not match its manifest.");
    if (config.imageManifest && !config.inputs.includes(manifest.artifact.path)) {
      throw new Error("The FPGA image is missing from backends.lab.inputs.");
    }
    const listedAssets = [];
    for (const reference of config.inputs) listedAssets.push(await hashedAsset(workspace, reference, "lab-input"));
    const assetMap = new Map();
    for (const asset of [
      ...listedAssets,
      manifestAsset.asset,
      acceptanceAsset.asset,
      profileAsset.asset,
      imageAsset,
      ...(fixtureAsset ? [fixtureAsset.asset] : []),
    ]) {
      const key = `${asset.role}:${asset.path ?? asset.sha256}`;
      if (!assetMap.has(key)) assetMap.set(key, { role: asset.role, path: asset.path, sha256: asset.sha256 });
    }
    report.assets = [...assetMap.values()];
    report.inputFingerprint = sha256(JSON.stringify(report.assets));

    let transport = labConfig.transport;
    if (fixtureAsset) transport = new FixtureLabTransport(fixtureAsset.value);
    if (!transport && labConfig.sshAlias) transport = new SshLabTransport(labConfig);
    if (!transport || typeof transport.runJob !== "function") {
      return unavailable(report, "The operator supplied no fixture or physical lab transport.");
    }
    const mode = transport.mode;
    if (!new Set(["fixture", "physical"]).has(mode)) throw new Error("The lab transport must identify itself as fixture or physical.");
    if (mode === "physical" && (labConfig.authorizePhysical !== true || profile?.approval?.physicalLoopback !== true)) {
      return unavailable(report, "Physical execution requires explicit operator and equipment-profile authorization.");
    }

    const jobId = randomUUID();
    const request = {
      protocol: 1,
      type: "run",
      jobId,
      device: {
        product: profile.device.product,
        serial: profile.device.serial,
        target: profile.device.target,
      },
      uhd: { minimumVersion: profile.uhd.minimumVersion },
      artifact: {
        sha256: manifest.artifact.sha256,
        remoteAssetId: profile.artifact.remoteAssetId,
      },
      test: {
        kind: "attenuated-rf-loopback",
        interfaceId: manifest.testInterface.id,
        acceptanceSha256: acceptanceAsset.asset.sha256,
        loopback: profile.loopback,
      },
      guards: { timeoutMs },
    };

    const controller = new AbortController();
    let timedOut = false;
    const abort = () => controller.abort(ctx.signal?.reason);
    ctx.signal?.addEventListener("abort", abort, { once: true });
    if (ctx.signal?.aborted) abort();
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort(new Error("Lab job timed out."));
    }, timeoutMs);
    timer.unref();
    const events = [];
    let response;
    try {
      response = await transport.runJob(request, {
        signal: controller.signal,
        onEvent(event) {
          if (event?.jobId !== jobId || event?.protocol !== 1) return;
          events.push(event);
          report.trace.push({
            time: Number.isSafeInteger(event.sequence) ? event.sequence : report.trace.length + 1,
            signal: "lab.worker.stage",
            value: event.stage,
            detail: Object.fromEntries(Object.entries(event).filter(([key]) => !["protocol", "type", "jobId", "sequence", "stage"].includes(key))),
          });
        },
      });
    } finally {
      clearTimeout(timer);
      ctx.signal?.removeEventListener("abort", abort);
    }
    if (Array.isArray(response?.events)) {
      for (const event of response.events) {
        if (event?.jobId !== jobId || events.some((known) => known.sequence === event.sequence && known.stage === event.stage)) continue;
        events.push(event);
        report.trace.push({ time: event.sequence || report.trace.length + 1, signal: "lab.worker.stage", value: event.stage });
      }
    }
    report.diagnostics.push(...(Array.isArray(response?.diagnostics) ? response.diagnostics : []));
    report.artifacts = await materializeCaptureAssets(response?.capture, ctx.outDir);
    report.evidence = {
      mode,
      jobId,
      manifestSha256: manifestAsset.asset.sha256,
      imageSha256: manifest.artifact.sha256,
      sourceRevision: manifest.source.revision,
      sourceContentFingerprint: manifest.source.contentFingerprint,
      target: manifest.target,
      testInterface: manifest.testInterface,
      deviceBuildId: response?.artifact?.deviceBuildId ?? null,
      loaderEvidenceSha256: response?.artifact?.loaderEvidenceSha256 ?? null,
      identity: response?.identity ?? null,
      cleanup: response?.cleanup ?? null,
      capture: response?.capture ? {
        alignment: response.capture.alignment ?? null,
        lostSamples: response.capture.lostSamples ?? null,
        metrics: response.capture.metrics ?? null,
        assets: (response.capture.assets ?? []).map((asset) => ({
          id: asset.id ?? null,
          filename: asset.filename ?? null,
          mediaType: asset.mediaType ?? null,
          bytes: asset.bytes ?? null,
          sha256: asset.sha256 ?? null,
        })),
      } : null,
    };

    if (timedOut) {
      report.status = "error";
      report.diagnostics.push(`Lab job exceeded ${timeoutMs} ms; the worker recovery contract applies.`);
      return report;
    }
    if (controller.signal.aborted) {
      report.status = "error";
      report.diagnostics.push("Lab job was interrupted; the worker recovery contract applies.");
      return report;
    }
    if (response?.status === "unavailable") {
      return unavailable(report, "The selected lab rig is unavailable; physical evidence remains pending.");
    }
    if (response?.status !== "completed") {
      report.status = "error";
      if (ctx.signal?.aborted || response?.interrupted) report.diagnostics.push("Lab job was interrupted; recovery and release evidence is retained in the trace.");
      else report.diagnostics.push("The lab worker did not complete the guarded job.");
      return report;
    }

    report.checks = captureChecks(response, acceptance, manifest, profile, events, report.artifacts);
    report.firstMismatch = report.checks.find((check) => !check.passed) || null;
    if (report.firstMismatch) {
      report.status = "failed";
      report.diagnostics.push(`First lab mismatch: ${report.firstMismatch.label}.`);
      return report;
    }
    if (mode === "fixture") {
      report.status = "pending";
      report.physicalEvidence = "pending";
      report.diagnostics.push("Fixture protocol and comparator checks passed; no physical-hardware pass is claimed.");
    } else {
      report.status = "passed";
      report.physicalEvidence = "passed";
      report.diagnostics.push("Guarded physical loopback met the pre-commissioned acceptance ranges.");
    }
    return report;
  } catch (error) {
    report.status = "error";
    report.diagnostics.push(error instanceof Error ? error.message : String(error));
    return report;
  }
}
