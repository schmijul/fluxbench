import { compareUhdVersion } from "./uhd-version.mjs";

const sharedReservations = new Set();

function delay(milliseconds, signal) {
  if (!milliseconds && !signal?.aborted) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", abort);
      resolve();
    }, milliseconds);
    const abort = () => {
      clearTimeout(timer);
      const error = new Error("Fixture lab job was interrupted.");
      error.name = "AbortError";
      reject(error);
    };
    if (signal?.aborted) abort();
    else signal?.addEventListener("abort", abort, { once: true });
  });
}

/**
 * Data-driven transport used by public tests. It exercises the same atomic
 * reservation/job/recovery protocol as a physical worker, but never claims to
 * be physical evidence and never invents capture measurements.
 */
export class FixtureLabTransport {
  constructor(fixture, options = {}) {
    this.mode = "fixture";
    this.fixture = structuredClone(fixture || {});
    this.delayMs = options.delayMs || 0;
    this.reservations = options.reservations || sharedReservations;
    this.events = [];
  }

  async runJob(request, { signal, onEvent } = {}) {
    const emit = (stage, detail = {}) => {
      const event = {
        protocol: 1,
        type: "event",
        jobId: request.jobId,
        sequence: this.events.length + 1,
        stage,
        ...detail,
      };
      this.events.push(event);
      onEvent?.(event);
    };
    const serial = request?.device?.serial;
    if (!serial) return { status: "error", diagnostics: ["Fixture request has no device serial."] };
    if (signal?.aborted) return { status: "error", interrupted: true, diagnostics: ["Fixture lab job was interrupted before reservation."] };
    if (this.reservations.has(serial)) {
      emit("reservation-rejected", { reason: "device-busy" });
      return { status: "unavailable", diagnostics: [`Device ${serial} is already reserved.`] };
    }

    this.reservations.add(serial);
    emit("reserved", { serial });
    try {
      const actual = this.fixture.device || {};
      if (
        actual.product !== request.device.product ||
        actual.serial !== request.device.serial ||
        actual.target !== request.device.target
      ) {
        emit("identity-rejected", { reason: "device-mismatch" });
        return { status: "unavailable", diagnostics: ["The reserved fixture device does not match the requested product, serial and target."] };
      }
      if (compareUhdVersion(this.fixture.uhdVersion, request.uhd.minimumVersion) < 0) {
        emit("identity-rejected", { reason: "uhd-version" });
        return { status: "unavailable", diagnostics: [`Fixture UHD ${this.fixture.uhdVersion} is older than ${request.uhd.minimumVersion}.`] };
      }
      emit("identified", { product: actual.product, serial: actual.serial, target: actual.target, uhdVersion: this.fixture.uhdVersion });

      const commissioned = this.fixture.commissionedLoopback;
      if (commissioned) {
        const requested = request?.test?.loopback;
        const rangeKeys = ["attenuationDb", "txGainDb", "rxGainDb", "centerFrequencyHz", "sampleRateHz"];
        const withinRanges = rangeKeys.every((key) => {
          const range = commissioned[key];
          return Number.isFinite(requested?.[key]) && requested[key] >= range?.min && requested[key] <= range?.max;
        });
        if (
          requested?.approved !== true ||
          requested?.profileId !== commissioned.profileId ||
          request?.test?.interfaceId !== commissioned.interfaceId ||
          request?.test?.acceptanceSha256 !== commissioned.acceptanceSha256 ||
          !withinRanges
        ) {
          emit("request-rejected", { reason: "loopback-not-commissioned" });
          return { status: "unavailable", diagnostics: ["Requested loopback settings are outside this fixture's commissioned profile."] };
        }
      }

      if (this.fixture.imageSha256 !== request.artifact.sha256) {
        emit("artifact-rejected", { reason: "image-hash" });
        return {
          status: "completed",
          identity: { ...actual, uhdVersion: this.fixture.uhdVersion },
          artifact: { sha256: this.fixture.imageSha256 || null, loaderEvidenceSha256: this.fixture.loaderEvidenceSha256 || null },
          reservation: { acquired: true, released: false },
          cleanup: { restored: false },
          capture: null,
          diagnostics: ["Fixture worker image hash does not match the requested artifact."],
        };
      }
      emit("artifact-verified", { sha256: this.fixture.imageSha256 });
      emit("image-loaded", { buildId: this.fixture.deviceBuildId || null });
      emit("capture-started", { interfaceId: request.test.interfaceId });
      await delay(this.delayMs, signal);
      if (!this.fixture.capture) {
        emit("capture-unavailable");
        return { status: "unavailable", diagnostics: ["The fixture supplies no capture result."] };
      }
      emit("capture-complete");
      emit("restored");
      return {
        status: "completed",
        identity: { ...actual, uhdVersion: this.fixture.uhdVersion },
        artifact: {
          sha256: this.fixture.imageSha256,
          deviceBuildId: this.fixture.deviceBuildId || null,
          loaderEvidenceSha256: this.fixture.loaderEvidenceSha256 || null,
        },
        reservation: { acquired: true, released: false },
        cleanup: { restored: true, loaderEvidenceSha256: this.fixture.recoveryLoaderEvidenceSha256 || null },
        capture: structuredClone(this.fixture.capture),
        diagnostics: [...(this.fixture.diagnostics || [])],
      };
    } catch (error) {
      emit("recovering", { reason: error?.name === "AbortError" ? "interrupted" : "error" });
      emit("restored");
      return {
        status: "error",
        interrupted: error?.name === "AbortError",
        diagnostics: [error instanceof Error ? error.message : String(error)],
        cleanup: { restored: true, loaderEvidenceSha256: this.fixture.recoveryLoaderEvidenceSha256 || null },
        reservation: { acquired: true, released: false },
      };
    } finally {
      this.reservations.delete(serial);
      emit("released", { serial });
    }
  }
}
