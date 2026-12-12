"""Evaluate post-FFT, uncoded I/Q equalizers on a held-out Studio frame."""
from __future__ import annotations

import math


def _weights(model):
    import numpy as np
    if not isinstance(model, dict) or model.get("format") != "fluxbench-iq-mlp-v1":
        raise ValueError("Expected a Fluxbench I/Q equalizer")
    weights = model.get("weights")
    seed = model.get("trainSeed")
    if (not isinstance(weights, list) or len(weights) != 84
            or not all(type(v) in (float, int) and -100 <= v <= 100 for v in weights)
            or type(seed) is not int or not 1 <= seed <= 4294967295):
        raise ValueError("Invalid training seed or equalizer weights")
    return np.asarray(weights, dtype=np.float32).reshape(12, 7)


def export_onnx(model):
    """Build a checked ONNX graph from exported numerical weights. Return bytes."""
    from onnx import TensorProto, helper, numpy_helper, checker
    import numpy as np

    w = _weights(model)
    tensors = [numpy_helper.from_array(a, name) for name, a in (
        ("W", w[:, :4].T), ("bias", w[:, 4]), ("out", w[:, 5:]),
        ("skip", np.eye(4, 2, dtype=np.float32)))]
    graph = helper.make_graph([
        helper.make_node("Gemm", ["pairs", "W", "bias"], ["activation"]),
        helper.make_node("Tanh", ["activation"], ["hidden"]),
        helper.make_node("MatMul", ["hidden", "out"], ["delta"]),
        helper.make_node("MatMul", ["pairs", "skip"], ["raw"]),
        helper.make_node("Add", ["raw", "delta"], ["equalized"]),
    ], "fluxbench-iq-mlp-v1",
        [helper.make_tensor_value_info("pairs", TensorProto.FLOAT, ["samples", 4])],
        [helper.make_tensor_value_info("equalized", TensorProto.FLOAT, ["samples", 2])],
        initializer=tensors)
    network = helper.make_model(graph, opset_imports=[helper.make_opsetid("", 17)], ir_version=8)
    helper.set_model_props(network, {"trainSeed": str(model["trainSeed"])})
    checker.check_model(network)
    return network.SerializeToString()


def evaluate_equalizer(frame, model):
    """Compare a JSON model, trusted ONNX Runtime session or Python callable on traces=True output.

    Input rows contain I, Q, mirror I, mirror Q. Output is a pair per row.
    The callable receives only the observations. No project code is executed.
    """
    import numpy as np

    c = frame["config"]
    if c["code"] != "none" or "constellation" not in frame:
        raise ValueError("Use run_ofdm with traces=True and FEC off")
    carriers = frame["carriers"]
    if not carriers or carriers != [-k for k in reversed(carriers)]:
        raise ValueError("Expected symmetric OFDM data bins")
    obs = np.asarray(frame["constellation"], dtype=np.float32)
    count = len(carriers)*c["symbols"]
    if obs.shape != (count, 2) or not np.isfinite(obs).all():
        raise ValueError("Reduce the frame to at most 8192 uncoded observations")
    mirror = obs.reshape(c["symbols"], -1, 2)[:, ::-1].reshape(-1, 2)
    pairs = np.ascontiguousarray(np.column_stack((obs, mirror)))
    if isinstance(model, dict):
        w = _weights(model)
        if c["seed"] == model["trainSeed"]:
            raise ValueError("Use a different seed for testing")
        predicted = obs + np.tanh(pairs @ w[:, :4].T + w[:, 4]) @ w[:, 5:]
    elif callable(model):
        predicted = model(pairs)
    else:
        metadata = model.get_modelmeta().custom_metadata_map
        if str(c["seed"]) == metadata.get("trainSeed"):
            raise ValueError("Use a different seed for testing")
        predicted = model.run(None, {model.get_inputs()[0].name: pairs})[0]
    predicted = np.asarray(predicted, dtype=np.float64)
    if predicted.shape != obs.shape or not np.isfinite(predicted).all():
        raise ValueError("Expected a finite I/Q pair per data carrier")
    width = int(math.log2(c["modulation"]))
    bits = np.frombuffer(frame["txBits"], dtype=np.uint8).reshape(count, width)
    shifts = np.arange(width-1, -1, -1)
    reference = np.asarray(frame["reference"], dtype=np.float64)
    targets = reference[bits @ (1 << shifts)]
    evm = 100 * math.sqrt(float(np.sum((predicted - targets)**2) / np.sum(targets**2)))
    # Bound temporary memory even for 1024-QAM.
    decisions = np.concatenate([
        np.argmin(((predicted[i:i+128, None] - reference)**2).sum(axis=2), axis=1)
        for i in range(0, count, 128)])
    errors = int(np.count_nonzero(((decisions[:, None] >> shifts) & 1) != bits))
    return dict(bits=int(bits.size), errors=errors, ber=errors/bits.size, evm=evm)
