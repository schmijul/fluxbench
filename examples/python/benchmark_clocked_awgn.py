"""Time the default RF World TX → AWGN → drifting RX and check each capture."""
import platform
import statistics
import time

import numpy as np

from fluxbench import World, channels


def benchmark():
    count = 131072
    rate, carrier, ppm, snr = 20e6, 915e6, 20, 20
    tone = .31 * rate
    signal = np.exp(2j*np.pi*(tone/rate)*np.arange(count))
    # RX drift changes both sampling instants and the LO. A 128-sample
    # guard at each edge excludes finite-burst transients from the checks.
    guard = slice(128, -128)
    times = np.arange(count)[guard] / (rate * (1 + ppm*1e-6))
    reference = np.exp(2j*np.pi*(tone - carrier*ppm*1e-6)*times)
    durations = []
    for seed in range(6):
        world = World(seed=seed)
        tx = world.add_radio(sample_rate=rate, frequency=carrier)
        rx = world.add_radio(sample_rate=rate, frequency=carrier, clock_ppm=ppm)
        world.connect(tx, rx, channels.AWGN(snr_db=snr))
        start = time.perf_counter()
        tx.send(signal)
        received = rx.receive(count)
        elapsed = time.perf_counter() - start
        # Independently reconstruct the link's seeded complex white noise.
        normal = np.random.default_rng([seed, 2, 0]).standard_normal((count, 2))[guard]
        noise = (normal[:, 0]+1j*normal[:, 1]) * (10**(-snr/20)/np.sqrt(2))
        noise *= np.exp(-2j*np.pi*carrier*ppm*1e-6*times)
        residual = received[guard] - reference
        evm = np.sqrt(np.mean(abs(residual-noise)**2))
        measured = -10*np.log10(np.mean(abs(residual)**2))
        if not (evm < .001 and abs(measured-snr) < .1):
            raise AssertionError(f"Incorrect drift or AWGN, EVM {evm}, SNR {measured} dB")
        if seed:  # discard warmup
            durations.append(elapsed)
    speed = count / statistics.median(durations) / 1e6
    print(f"{platform.platform()}, Python {platform.python_version()}, NumPy {np.__version__}")
    print(f"{count} complex samples, World sinc, AWGN {snr} dB, RX +{ppm} ppm")
    print("Elapsed seconds", [round(d, 6) for d in durations])
    print(f"Median {speed:.3f} MS/s, 20 MS/s target {'met' if speed >= 20 else 'unmet'}")


if __name__ == "__main__":
    benchmark()
