import { GPIO_PROFILE, validateMask } from "./profile.mjs";

function coded(message, code) {
  return Object.assign(new Error(message), { code });
}

export class ManualGpioService {
  constructor(emulator, trace, diagnostics, parts = { uno: "uno", usrp: "usrp" }) {
    this.emulator = emulator;
    this.trace = trace;
    this.diagnostics = diagnostics;
    this.parts = parts;
    this.direction = 0;
    this.output = 0;
    this.lastTrace = new Map();
    this.floatingWarnings = new Set();
    this.record(`${parts.usrp}.pin.FP0.0`, 0);
    this.record(`${parts.usrp}.pin.FP0.1`, 0);
    this.record(`${parts.uno}.pin.D2`, 0);
    this.record(`${parts.uno}.pin.D7`, 0);
  }

  record(signal, value, time = this.emulator.cycles) {
    if (this.lastTrace.get(signal) === value) return;
    this.lastTrace.set(signal, value);
    this.trace.push({ time, signal, value });
  }

  observeUno({ port, bit, state, cycles }) {
    if (port === "D" && bit === 2) {
      if (state <= 1) this.record(`${this.parts.uno}.pin.D2`, state === 1 ? 1 : 0, cycles);
    }
    if (port === "D" && bit === 7) {
      const driven = state <= 1;
      const value = driven ? Number(state === 1) : null;
      this.record(`${this.parts.uno}.pin.D7`, value, cycles);
      if (!(this.direction & (1 << GPIO_PROFILE.b200.acknowledgeBit))) {
        // As in read(), the manual FP0.1 input reads LOW if Uno D7 is no longer an output.
        this.record(`${this.parts.usrp}.pin.FP0.1`, value ?? 0, cycles);
      }
    }
  }

  #bank(bank) {
    if (bank !== GPIO_PROFILE.b200.bank) throw coded(`Unsupported GPIO bank ${bank}; expected FP0.`, "UNSUPPORTED_BANK");
  }

  #propagateRequest() {
    const bit = GPIO_PROFILE.b200.requestBit;
    if (!(this.direction & (1 << bit))) return;
    const value = (this.output >> bit) & 1;
    this.emulator.setInput(GPIO_PROFILE.uno.requestPin, value);
    this.record(`${this.parts.usrp}.pin.FP0.0`, value);
    this.record(`${this.parts.uno}.pin.D2`, value);
  }

  setDirection(bank, mask, value) {
    this.#bank(bank);
    validateMask(mask);
    validateMask(value);
    if (value & ~mask) throw coded("Direction value contains bits outside its mask.", "VALUE_OUTSIDE_MASK");
    this.direction = (this.direction & ~mask) | (value & mask);
    if (this.direction & (1 << GPIO_PROFILE.b200.acknowledgeBit)) {
      if (this.emulator.isOutput(GPIO_PROFILE.uno.acknowledgePin)) {
        throw coded("Both the B200mini and Uno drive the acknowledgment net.", "DRIVER_CONFLICT");
      }
    }
    this.#propagateRequest();
    return this.direction;
  }

  write(bank, mask, value) {
    this.#bank(bank);
    validateMask(mask);
    validateMask(value);
    if (value & ~mask) throw coded("Output value contains bits outside its mask.", "VALUE_OUTSIDE_MASK");
    if ((mask & this.direction) !== mask) throw coded("A masked output write targeted an input GPIO.", "DIRECTION_MISMATCH");
    this.output = (this.output & ~mask) | (value & mask);
    this.#propagateRequest();
    return this.output;
  }

  read(bank, mask) {
    this.#bank(bank);
    validateMask(mask);
    let value = this.output & this.direction & mask;
    for (let bit = 0; bit < 8; bit += 1) {
      const bitMask = 1 << bit;
      if (!(mask & bitMask) || (this.direction & bitMask)) continue;
      if (bit === GPIO_PROFILE.b200.acknowledgeBit) {
        if (this.emulator.isOutput(GPIO_PROFILE.uno.acknowledgePin)) {
          if (this.emulator.pinValue(GPIO_PROFILE.uno.acknowledgePin)) value |= bitMask;
        } else if (!this.floatingWarnings.has(bit)) {
          this.floatingWarnings.add(bit);
          this.diagnostics.push("FP0.1 reads LOW while Uno D7 is not configured as an output.");
        }
      } else if (!this.floatingWarnings.has(bit)) {
        this.floatingWarnings.add(bit);
        this.diagnostics.push(`Unconnected FP0.${bit} input reads LOW.`);
      }
    }
    return value;
  }

  advanceUs(microseconds) {
    this.emulator.advanceUs(microseconds);
    return this.emulator.cycles;
  }

  handle(request) {
    if (!request || !Number.isInteger(request.id) || typeof request.op !== "string") {
      throw coded("Each JSON Lines request needs an integer id and operation.", "INVALID_REQUEST");
    }
    switch (request.op) {
      case "set_direction": return { value: this.setDirection(request.bank, request.mask, request.value) };
      case "write": return { value: this.write(request.bank, request.mask, request.value) };
      case "read": return { value: this.read(request.bank, request.mask) };
      case "sleep_us": return { cycles: this.advanceUs(request.duration) };
      default: throw coded(`Unsupported GPIO operation ${request.op}.`, "UNSUPPORTED_OPERATION");
    }
  }
}
