"""Trace a metal reflector with optional Sionna RT and replay it in RF World."""

import numpy as np

from fluxbench import World, channels


CARRIER = 3_500_000_000
RATE = 200_000_000
TAPS = 24
C = 299_792_458


def trace():
    import mitsuba as mi

    mi.set_variant("llvm_ad_mono_polarized")
    from sionna import rt

    scene = rt.load_scene(rt.scene.simple_reflector)
    scene.frequency = CARRIER
    scene.bandwidth = RATE
    scene.tx_array = scene.rx_array = rt.PlanarArray(
        num_rows=1, num_cols=1, pattern="iso", polarization="V"
    )
    scene.add(rt.Transmitter(name="tx", position=[-6, 0.1, 8]))
    scene.add(rt.Receiver(name="rx", position=[6, 0.1, 8]))
    paths = rt.PathSolver()(
        scene, max_depth=1, refraction=False, seed=42,
        samples_per_src=65_536, max_num_paths_per_src=256,
    )
    taps = paths.taps(
        bandwidth=RATE, l_min=0, l_max=TAPS - 1,
        normalize=False, normalize_delays=False, out_type="numpy",
    )
    gains, delays = paths.cir(normalize_delays=False, out_type="numpy")
    order = delays[0, 0].argsort()
    return taps[0, 0, 0, 0, 0], gains[0, 0, 0, 0, order, 0], delays[0, 0, order]


def main():
    taps, gains, delays = trace()
    world = World(seed=42)
    tx = world.add_radio(name="TX", frequency=CARRIER, sample_rate=RATE)
    rx = world.add_radio(name="RX", frequency=CARRIER, sample_rate=RATE)
    world.connect(tx, rx, channels.MeasuredImpulse(taps, sample_rate=RATE))

    # Split the read between the direct and reflected peaks. Include the FIR tail.
    iq = np.array([1, 1j, 0, 0.5, -1, 0, -0.5j]) / 4
    tx.send(iq)
    first = rx.receive(11)
    tail = rx.receive(len(iq) + TAPS - 1 - len(first))
    received = np.concatenate([first, tail])

    # Mirror the RX across z=0. For vertical polarization, a perfect conductor
    # approximates this scene's metal with a positive image coefficient.
    distances = np.array([12, np.hypot(12, 16)])
    times = distances / C
    image = np.exp(-2j * np.pi * CARRIER * times) / (4 * np.pi * CARRIER * times)
    np.testing.assert_allclose(delays, times, rtol=1e-6, atol=0)
    np.testing.assert_allclose(gains, image, rtol=1e-3, atol=0)

    # Rebuild fractional-delay pulses from the ray gains and geometry, not taps.
    pulse = np.sinc(np.arange(TAPS)[:, None] - RATE * times) @ gains
    expected = np.zeros_like(received)
    for k, sample in enumerate(iq):
        expected[k:k + TAPS] += sample * pulse
    error = np.linalg.norm(received - expected) / np.linalg.norm(expected)
    if not error < 1e-5:
        raise AssertionError(f"RF World relative L2 error: {error:g}")

    print(f"Sionna RT metal reflector, ideal radios at {CARRIER / 1e9:g} GHz, {RATE / 1e6:g} MS/s")
    for label, delay, gain in zip(("Direct", "Reflection"), delays, gains):
        print(f"{label}: {delay * 1e9:.3f} ns, {20 * np.log10(abs(gain)):.2f} dB")
    print(f"RF World: {len(received)} RX samples, relative L2 error {error:.2e}")


if __name__ == "__main__":
    main()
