# Test a neural equalizer

Open **Tools → Neural receiver**. The first experiment trains on one synthetic 64-QAM frame with a 2.5 dB I/Q gain difference, 9° phase error and 30 dB SNR. The channel estimator, conventional equalizer and CFO correction are disabled for this impairment example. The two charts use the same test observations, axis limits and modulation. Their reference is the known test payload. Model training uses only the training frame.

Use **Current OFDM settings** for an experiment of your own. Choose **FEC off** in Signal, keep FFT size × number of data symbols at or below 8,192 and choose a different seed for testing. The conventional receiver settings apply before the neural correction. A learned equalizer can make performance worse, particularly if the channel changes. Compare several independent test seeds. Zero observed errors on one frame is inconclusive.

A 12-unit tanh network estimates a residual on each complex data point. The four inputs are I and Q on the received carrier and its mirror carrier, in that order. Time-domain quadrature imbalance couples these carriers. Online gradient descent uses squared error, shuffled examples, gradient clipping and a decreasing step. The test payload never enters the network. The exported JSON contains the training seed and 84 numerical parameters. Save the Studio project separately for the source settings.

**Test a model or capture** supports reusing exported weights and a matching test frame from a recording. Use the same sample rate, payload configuration, test seed and two-symbol preamble as the generator. Supply CF32, SC16 or a SigMF pair with up to 65,536 samples. The recording replaces only the test channel. A seed check cannot detect mislabeled captures or training data reused outside Fluxbench.

## Python and ONNX

Install NumPy for local inference. To generate and run a portable graph, also install ONNX and ONNX Runtime. Run from a checkout with the python directory on PYTHONPATH. This example matches the built-in training setup and test seed.

```python
import json
from pathlib import Path
import onnxruntime as ort
from fluxbench import run_ofdm, evaluate_equalizer, export_onnx

model = json.loads(Path("fluxbench-equalizer.json").read_text())
frame = run_ofdm(dict(iqGain=2.5, iqPhase=9, correctCfo=False, estimator="none",
                      equalizer="none", seed=93), traces=True)
print(frame["metrics"], evaluate_equalizer(frame, model))
graph = export_onnx(model)
Path("equalizer.onnx").write_bytes(graph)
session = ort.InferenceSession(graph, providers=["CPUExecutionProvider"])
print(evaluate_equalizer(frame, session))
```

A trusted local function can also receive the float32 array of shape (N, 4) and return (N, 2). For an existing PyTorch module on CPU, call module.eval() and pass a function using torch.from_numpy, torch.inference_mode and a NumPy output. The caller must enforce train/test separation for third-party models.
