"""Coherent uncoded BER acceptance catalog. See docs/rf-catalog.md."""
from copy import deepcopy
import json
from math import log, log2
from pathlib import Path
import subprocess

import numpy as np

from fluxbench import channels


MODEMS = {"BPSK": 2, "QPSK": 4, "16-QAM": 16, "64-QAM": 64, "256-QAM": 256,
          "FSK": 2, "OFDM": 4}
CHANNELS = {"AWGN": channels.Ideal(), "Rayleigh": channels.Rayleigh(),
            "Rician": channels.Rician(k_factor_db=6), "Nakagami": channels.Nakagami(m=2)}
DB = (0, 5)
TRIALS = 32768


def reference(channel, modem, db):
    """Integrate Gaussian threshold crossings with Craig's Q representation."""
    theta = (np.arange(4096) + .5) * (np.pi / 8192)
    order = MODEMS[modem]
    es = log2(order) * 10**(db / 10)

    def tail(distance):
        # Q(distance * sqrt(2 Es |H|² / N0)) averaged via E[exp(-s |H|²)].
        s = es * distance**2 / np.sin(theta)**2
        if channel == "AWGN":
            transform = np.exp(-s)
        elif channel == "Rayleigh":
            transform = 1 / (1 + s)
        elif channel == "Nakagami":
            transform = (1 + s/2)**-2
        elif channel == "Rician":
            k = 10**.6
            transform = (1+k)/(1+k+s) * np.exp(-k*s/(1+k+s))
        else:
            raise ValueError(channel)
        return float(transform.mean()) / 2

    if modem == "FSK":
        return tail(1/np.sqrt(2))
    if modem == "BPSK":
        return tail(1)
    # Exact Gray-PAM transition probabilities along one axis of square QAM.
    # Include multi-threshold jumps, appreciable in deep fades.
    n = int(np.sqrt(order))
    half_step = np.sqrt(1.5 / (order-1))
    tails = [tail((2*i+1)*half_step) for i in range(n-1)] + [0]
    gray = [i ^ (i >> 1) for i in range(n)]
    errors = 0.
    for i in range(n):
        for j in range(n):
            if i != j:
                jump = abs(i-j)
                prob = tails[jump-1] - (tails[jump] if 0 < j < n-1 else 0)
                errors += prob * bin(gray[i] ^ gray[j]).count("1")
    return errors / (n * log2(n))


def interval(mean):
    """Invert bounded-mean Chernoff tails, Bonferroni over the whole grid."""
    tests = len(CHANNELS) * len(MODEMS) * len(DB)
    limit = log(2*tests/.05) / TRIALS

    def endpoint(outside):
        inside = mean
        for _ in range(52):
            p = (inside + outside)/2
            if p in (0, 1):
                return p
            divergence = (mean * log(mean/p) if mean else 0)
            if mean < 1:
                divergence += (1-mean) * log((1-mean)/(1-p))
            if divergence > limit:
                outside = p
            else:
                inside = p
        return outside

    return endpoint(0), endpoint(1)


def gains(model, rng):
    # Fresh static channel for every independent trial. Reuse its exact
    # coefficient across the frame and for the ideal channel estimate.
    return np.array([deepcopy(model).process([1], sample_rate=1, time=0, rng=rng)[0]
                     for _ in range(TRIALS)])[:, None]


def simulate(modem, points, gain, db, rng):
    order = len(points)
    width = int(log2(order))
    labels = rng.integers(order, size=(TRIALS, 8))
    tx = points[labels]
    if modem == "OFDM":
        tx = np.fft.ifft(tx, norm="ortho")
        tx = np.concatenate((tx[:, -2:], tx), axis=1)
    if modem == "FSK":
        # Orthogonal, unit-energy, two-sample complex tones at 0 and fs/2.
        tones = np.array([[1, 1], [1, -1]]) / np.sqrt(2)
        tx = tones[labels].reshape(TRIALS, -1)

    snr = channels.convert_snr(db, order, "ebn0", "snr", 2 if modem == "FSK" else 1)
    noise = channels.AWGN(snr, signal_power=.5 if modem == "FSK" else 1)
    rx = noise.process((gain * tx).ravel(), sample_rate=1, time=0, rng=rng).reshape(tx.shape) / gain
    if modem == "OFDM":
        rx = np.fft.fft(rx[:, 2:], norm="ortho")
    if modem == "FSK":
        decisions = (rx.real.reshape(TRIALS, -1, 2) @ tones.T).argmax(axis=-1)
    else:
        # Euclidean nearest point using the actual Studio constellation.
        decisions = np.empty_like(labels)
        for start in range(0, TRIALS, 512):
            part = slice(start, start+512)
            decisions[part] = np.abs(rx[part, :, None] - points).argmin(axis=-1)
    hamming = np.array([bin(i).count("1") for i in range(order)])
    return float(hamming[labels ^ decisions].mean() / width)


def catalog():
    script = """
        import {constellationTable} from './dist/studio/ofdm.mjs';
        console.log(JSON.stringify([2,4,16,64,256].map(n=>constellationTable(n).points)));
    """
    tables = json.loads(subprocess.check_output(
        ["node", "--input-type=module", "-e", script], cwd=Path(__file__).resolve().parents[2]))
    points = {len(table): np.array([complex(*xy) for xy in table]) for table in tables}
    rng = np.random.default_rng(0)
    for channel, model in CHANNELS.items():
        gain = gains(model, rng)
        for modem, order in MODEMS.items():
            for db in DB:
                observed = simulate(modem, points[order], gain, db, rng)
                yield channel, modem, db, observed, reference(channel, modem, db), *interval(observed)
