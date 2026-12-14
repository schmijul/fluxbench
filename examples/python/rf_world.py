"""Run an external QPSK modem over two virtual USRPs, then sweep four SDR pairs."""
import argparse
from pathlib import Path

import numpy as np
import fluxbench as fb


def modulate(bits):
    # Gray-coded QPSK, four rectangular samples per symbol.
    symbols = (0.5 - bits[::2]) + 1j * (0.5 - bits[1::2])
    return np.repeat(symbols, 4)


def demodulate(samples):
    symbols = samples.reshape(-1, 4).mean(axis=1)
    return np.column_stack((symbols.real < 0, symbols.imag < 0)).ravel()


def demo(folder):
    folder.mkdir(exist_ok=True, parents=True)
    bits = np.random.default_rng(42).integers(0, 2, 4096, dtype=np.uint8)
    iq = modulate(bits)
    world = fb.World(seed=42)
    tx = world.add_radio("usrp_b210", name="Modem", frequency=2.4e9,
                         sample_rate=10e6, gain=20)
    rx = world.add_radio("usrp_b205mini", name="Monitor", frequency=2.4e9,
                         sample_rate=10e6, gain=34, clock_ppm=12)
    world.connect(tx, rx, fb.channels.Rician(k_factor_db=9, doppler_hz=120,
                                              delay_spread=200e-9, path_loss_db=85))
    world.save(folder / "link.json")
    tx.send(iq)
    samples = rx.receive(iq.size)
    errors = np.count_nonzero(demodulate(samples) != bits)
    print(f"B210 → B205mini: {errors}/{bits.size} bit errors, {rx.stats['rx_clipped']} clipped samples")
    print(world.launch_gui(folder / "inspector.html", open_browser=False))

    replay = fb.World.load(folder / "link.json")
    replay["Modem"].send(iq)
    np.testing.assert_array_equal(replay["Monitor"].receive(iq.size), samples)

    experiment = fb.Experiment(transmitter=modulate, receiver=demodulate,
                               packet_bits=256, seed=42)
    results = experiment.sweep(
        radio=["ideal", "b210", "pluto", "hackrf"],
        channel=["awgn", "rician"],
        snr_db=range(-8, 13, 4),
        clock_offset_ppm=[0, 50],
        trials=12,
    ).run()
    print(f"{len(results.trials)} packets, {len(results.failures)} failed")
    if results.failures:
        failed = results.failures[0]
        assert experiment.replay(failed) == failed
    results.to_json(folder / "sweep.json")
    print(results.dashboard(folder / "sweep.html"))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, default=Path("rf-results"))
    demo(parser.parse_args().out)
