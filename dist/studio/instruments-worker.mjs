import { analyze, generate } from './instruments-rf.mjs';
import { simulate } from './ofdm.mjs';
import { readCapture } from './stream-files.mjs';

self.onmessage = async ({ data: { config, signal, files } }) => {
  try {
    let rate = config.rate,
      samples,
      name = '';
    if (config.source === 'tx' || config.source === 'rx') {
      const frame = simulate(signal);
      rate = frame.config.sampleRate;
      samples = frame[config.source];
    } else if (config.source === 'file') {
      if (!files?.length)
        throw Error('Choose a local I/Q recording. Recordings stay outside saved projects.');
      const capture = await readCapture(files);
      rate = capture.sampleRate ?? rate;
      name = capture.name;
      samples = capture.samples;
    } else samples = generate(config);
    const result = analyze(samples, rate, config);
    self.postMessage({ result, samples, name }, [samples.buffer]);
  } catch (e) {
    self.postMessage({ error: e.message });
  }
};
