"""Time the default RF World TX → AWGN → drifting RX and check each capture."""
import argparse
import platform
import statistics
import time

import numpy as np

from fluxbench import World, channels


def phase_table():
    """Benchmark-only approximation for the 129-tap RX sampling clock."""
    from fluxbench.streaming import _fractional_weights
    phases = 8192
    table = _fractional_weights(np, np.linspace(-.5, .5, phases + 1), 64)

    def lookup(array_module, fractions, radius):
        if radius != 64 or np.any(abs(fractions) > .5):
            return _fractional_weights(array_module, fractions, radius)
        return table[np.rint(fractions * phases).astype(np.intp) + phases // 2]

    return lookup


def benchmark(label="World sinc"):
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
    errors = []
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
        errors.append((evm, abs(measured-snr)))
        if not (evm < .001 and abs(measured-snr) < .1):
            raise AssertionError(f"Incorrect drift or AWGN, EVM {evm}, SNR {measured} dB")
        if seed:  # discard warmup
            durations.append(elapsed)
    speed = count / statistics.median(durations) / 1e6
    print(f"{platform.platform()}, Python {platform.python_version()}, NumPy {np.__version__}")
    print(f"{count} complex samples, {label}, AWGN {snr} dB, RX +{ppm} ppm")
    print(f"Max EVM {max(e[0] for e in errors):.8f}, max SNR error {max(e[1] for e in errors):.5f} dB")
    print("Elapsed seconds", [round(d, 6) for d in durations])
    print(f"Median {speed:.3f} MS/s, 20 MS/s target {'met' if speed >= 20 else 'unmet'}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--compare-table", action="store_true",
                        help="Also time an experimental nearest-phase lookup in this process only")
    args = parser.parse_args()
    benchmark()
    if args.compare_table:
        from unittest.mock import patch
        from fluxbench import streaming
        start = time.perf_counter()
        lookup = phase_table()
        print(f"Table setup {time.perf_counter() - start:.6f} s (excluded from throughput)")
        # Only the clock weights change. Both passes time the entire send/receive path.
        with patch.object(streaming, "_fractional_weights", lookup):
            benchmark("experimental 8192-phase sinc")
