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

const toUs = cycles => Math.floor(cycles / (GPIO_PROFILE.uno.clockHz / 1_000_000));

export class UnoEmulator {
  constructor(image, onPinChange = () => {}, { readVoltage, onTrace } = {}) {
    const {
      CPU, avrInstruction, AVRIOPort, AVRTimer,
      portBConfig, portCConfig, portDConfig, timer0Config, PinState,
      AVRADC, adcConfig, ADCMuxInputType,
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
    this.onTrace = onTrace;
    if (readVoltage) {
      this.adc = new AVRADC(this.cpu, adcConfig);
      const start = this.adc.onADCRead;
      const complete = this.adc.completeADCRead.bind(this.adc);
      let sample;
      this.adc.onADCRead = input => {
        sample = undefined;
        if (input.type === ADCMuxInputType.SingleEnded && input.channel < 6) {
          const pin = `A${input.channel}`;
          const cycles = this.cycles;
          const timeUs = toUs(cycles);
          const voltage = readVoltage(pin, timeUs, cycles);
          if (!Number.isFinite(voltage)) {
            throw new RangeError(`Uno ${pin} requires a finite input voltage.`);
          }
          this.adc.channelValues[input.channel] = voltage;
          sample = { source: pin, sampleCycles: cycles, sampleTimeUs: timeUs };
          this.onTrace?.({ cycles, timeUs, source: pin, quantity: "voltage", unit: "V", value: voltage });
        }
        start.call(this.adc, input);
      };
      this.adc.completeADCRead = value => {
        complete(value);
        if (sample) {
          const cycles = this.cycles;
          this.onTrace?.({ ...sample, cycles, timeUs: toUs(cycles), quantity: "adc", unit: "count", value });
          sample = undefined;
        }
      };
    }
    // ATmega328P data-space addresses and enable bits, independent of how
    // the sketch names the library or writes the corresponding register.
    for (const [address, mask, name] of [
      [0xc1, 0x18, "Serial (UART)"], // UCSR0B: RXEN0 or TXEN0
      [0xbc, 0x04, "Wire (I2C)"],    // TWCR: TWEN
      [0x4c, 0x40, "SPI"],           // SPCR: SPE
    ]) {
      this.cpu.writeHooks[address] = value => {
        if (value & mask) throw Object.assign(new Error("Unsupported Uno peripheral: " + name), {
          code: "UNSUPPORTED_PERIPHERAL",
        });
        return false;
      };
    }
    this.externalInputs = new Set();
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
        // avr8js models the latch separately from the external PIN level.
        if (!this.externalInputs.has(key) && (state === this.PinState.Input || state === this.PinState.InputPullUp)) {
          port.setPin(bit, state === this.PinState.InputPullUp);
        }
        const cycles = this.cycles;
        this.onPinChange({ port: portName, bit, state, cycles });
        const source = portName === "D" ? `D${bit}`
          : portName === "B" && bit < 6 ? `D${bit + 8}` : null;
        if (source && (state === this.PinState.High || state === this.PinState.Low)) {
          this.onTrace?.({ cycles, timeUs: toUs(cycles), source, quantity: "logic", unit: "1",
            value: Number(state === this.PinState.High) });
        }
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
    this.externalInputs.add(port + bit);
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
