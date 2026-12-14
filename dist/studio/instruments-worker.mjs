import { analyze, generate } from './instruments-rf.mjs';
import { capturePath, evaluateSignal } from './signal-engine.mjs';
import { readCapture } from './stream-files.mjs';
import { timeWindow } from './instruments-timeline.mjs';

self.onmessage = async ({ data: { config, signal, files, inputs, cursor } }) => {
  try {
    let rate = config.rate,
      samples,
      symbols,
      name = '';
    if (config.source === 'tx' || config.source === 'rx') {
      if (inputs.path.kind === 'capture') {
        if (!files?.length) throw Error('Reattach the saved OFDM recording under Recording.');
        const loaded = await readCapture(files);
        await capturePath(loaded.samples, loaded.sampleRate ?? inputs.path.sampleRate, inputs.path);
        inputs.capture = loaded.samples;
      }
      const frame = evaluateSignal(signal, inputs);
      name = frame.note;
      rate = frame.config.sampleRate;
      samples = frame[config.source];
      if (config.source === 'rx') {
        const stride = frame.config.fft + frame.config.cp;
        symbols = {
          start: frame.metrics.timing + 2 * stride,
          stride,
          evm: frame.evmSymbol,
          bins: frame.carriers.length,
          points: frame.constellation,
          decimation: Math.ceil((frame.config.symbols * frame.carriers.length) / 8192),
        };
      }
    } else if (config.source === 'file') {
      if (!files?.length)
        throw Error('Choose a local I/Q recording. Recordings stay outside saved projects.');
      const capture = await readCapture(files);
      rate = capture.sampleRate ?? rate;
      name = capture.name;
      samples = capture.samples;
    } else samples = generate(config);
    const interval = cursor == null ? null : timeWindow(samples.length / 2, rate, cursor, config.size);
    const result = analyze(
      interval ? samples.subarray(2 * interval.start, 2 * interval.end) : samples,
      rate,
      config,
    );
    self.postMessage({ result, samples, name, interval, symbols }, [samples.buffer]);
  } catch (e) {
    self.postMessage({ error: e.message });
  }
};
