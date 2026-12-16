"""Measure the effect of one synthetic echo using two ideal RF World radios."""

import numpy as np

from fluxbench import World, channels


RATE = 2_000_000
DELAY = 4
ECHO = -0.5j


def receive(iq, taps):
    world = World(seed=42)
    tx = world.add_radio(name="TX", sample_rate=RATE)
    rx = world.add_radio(name="RX", sample_rate=RATE)
    world.connect(tx, rx, channels.MeasuredImpulse(taps, sample_rate=RATE))
    tx.send(iq)
    return rx.receive(iq.size)


def main():
    direct_taps = [1]
    echo_taps = [1, *([0] * (DELAY - 1)), ECHO]

    # Send the same impulse, then two equal-amplitude tones, with a quiet gap.
    iq = np.zeros(48, dtype=complex)
    iq[0] = 0.125
    offset = RATE / 16
    tones = np.exp(2j * np.pi * np.array([-offset, offset])[:, None] * np.arange(32) / RATE)
    iq[16:] = 0.125 * tones.sum(axis=0)

    direct = receive(iq, direct_taps)
    reflected = receive(iq, echo_taps)
    expected = iq.copy()
    expected[DELAY:] += ECHO * iq[:-DELAY]
    np.testing.assert_allclose(direct, iq, atol=1e-12)
    np.testing.assert_allclose(reflected, expected, atol=1e-12)
    np.testing.assert_array_equal(np.flatnonzero(reflected[:16]), [0, DELAY])

    steady = slice(32, 48)
    gains = (tones[:, 16:].conj() @ reflected[steady]) / (tones[:, 16:].conj() @ direct[steady])
    np.testing.assert_allclose(gains, [1.5, 0.5], atol=1e-12)
    print("Synthetic baseband channel; ideal radios, no hardware or measurement data.")
    print(f"Impulse arrivals: sample 0 (direct), sample {DELAY} (echo, {1e6 * DELAY / RATE:g} µs)")
    for f, gain in zip((-offset, offset), gains):
        print(f"{f / 1e3:+g} kHz: {20 * np.log10(abs(gain)):+.2f} dB vs direct only")


if __name__ == "__main__":
    main()
