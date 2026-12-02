import { createRequire } from "node:module";
import { GPIO_PROFILE, unoPin } from "./profile.mjs";

const require = createRequire(import.meta.url);

export function loadAvr8js() {
  try {
    return require("avr8js");
  } catch (error) {
    if (error?.code === "MODULE_NOT_FOUND") {
      throw Object.assign(new Error("avr8js 0.21.1 is not installed; run `npm ci --prefix native/sil`."), {
        code: "MISSING_AVR8JS",
      });
    }
    throw error;
  }
}

export class UnoEmulator {
  constructor(image, onPinChange = () => {}) {
    const {
      CPU, avrInstruction, AVRIOPort, AVRTimer,
      portBConfig, portCConfig, portDConfig, timer0Config, PinState,
    } = loadAvr8js();
    const padded = image.byteLength % 2 ? Uint8Array.from([...image, 0xff]) : image;
    const words = new Uint16Array(padded.buffer, padded.byteOffset, padded.byteLength / 2);
    this.cpu = new CPU(words);
    this.avrInstruction = avrInstruction;
    this.PinState = PinState;
    this.ports = {
      B: new AVRIOPort(this.cpu, portBConfig),
      C: new AVRIOPort(this.cpu, portCConfig),
      D: new AVRIOPort(this.cpu, portDConfig),
    };
    this.timer0 = new AVRTimer(this.cpu, timer0Config);
    this.onPinChange = onPinChange;
    this.lastPins = new Map();
    for (const [name, port] of Object.entries(this.ports)) {
      port.addListener(() => this.#inspectPort(name));
      this.#inspectPort(name);
    }
  }

  get cycles() {
    return this.cpu.cycles;
  }

  #inspectPort(portName) {
    const port = this.ports[portName];
    for (let bit = 0; bit < 8; bit += 1) {
      const state = port.pinState(bit);
      const key = `${portName}${bit}`;
      if (this.lastPins.get(key) !== state) {
        this.lastPins.set(key, state);
        this.onPinChange({ port: portName, bit, state, cycles: this.cpu.cycles });
      }
    }
  }

  pinState(pin) {
    const { port, bit } = unoPin(pin);
    return this.ports[port].pinState(bit);
  }

  isOutput(pin) {
    const state = this.pinState(pin);
    return state === this.PinState.Low || state === this.PinState.High;
  }

  pinValue(pin) {
    return this.pinState(pin) === this.PinState.High ? 1 : 0;
  }

  setInput(pin, value) {
    const { port, bit } = unoPin(pin);
    if (this.isOutput(pin) && this.pinValue(pin) !== Number(Boolean(value))) {
      throw Object.assign(new Error(`Conflicting drivers on Uno ${pin}.`), { code: "DRIVER_CONFLICT" });
    }
    this.ports[port].setPin(bit, Boolean(value));
  }

  advanceCycles(count) {
    if (!Number.isSafeInteger(count) || count < 0) throw new Error("Cycle advance must be a non-negative safe integer.");
    const target = this.cpu.cycles + count;
    let instructions = 0;
    const instructionLimit = Math.max(100_000, count * 4 + 100_000);
    while (this.cpu.cycles < target) {
      this.avrInstruction(this.cpu);
      this.cpu.tick();
      instructions += 1;
      if (instructions > instructionLimit) {
        throw Object.assign(new Error("AVR execution did not advance within its instruction budget."), {
          code: "AVR_STALLED",
        });
      }
    }
    return this.cpu.cycles;
  }

  advanceUs(microseconds) {
    if (!Number.isSafeInteger(microseconds) || microseconds < 0) {
      throw new Error("Virtual clock sleeps must be non-negative integer microseconds.");
    }
    return this.advanceCycles(microseconds * (GPIO_PROFILE.uno.clockHz / 1_000_000));
  }
}
