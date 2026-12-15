# Round-trip ranging in a tunnel

**Replay the example** by opening [Tunnel.html](../Tunnel.html) from your checkout and pressing **Play**. The file contains the recorded results for both tunnels and works offline.

**Recompute the experiment** on Linux or macOS from the repository root on `main` with one command.

```sh
./tunnel
```

The launcher uses Python 3.9+ and your existing NumPy installation. If NumPy is missing, it uses Python’s venv module to install NumPy in `.fluxbench/tunnel-venv` on first use. On Ubuntu, installing `python3-numpy` also works. Each run writes an HTML report and CSV to a fresh directory under `.fluxbench`, prints their paths and opens the report on a graphical desktop. Try `./tunnel --radius-m 60` to change the bend.

## Python and CSV output

The moving virtual USRP sends a request to a fixed USRP at the tunnel entrance. The fixed USRP replies after a known turnaround interval. To choose the output filenames yourself, run the underlying Python example.

```bash
python -m pip install -e 'python[world]'
python examples/python/tunnel_rtt.py --html tunnel-report.html > tunnel-rtt.csv
```

Open `tunnel-report.html` in a browser. Use **Play** or the position slider to follow the same approach through both geometries. The HTML contains the computed results and works offline.

![At the first snapshot the straight tunnel has line of sight, while the bend causes an 18.21 m ranging error.](screenshots/tunnel-rtt.png)

The example uses a pair of virtual USRP X310 front ends. It defaults to a 110 m to 10 m approach at 12 m/s, a 55 m bend radius, a 2.45 GHz carrier, 100 MS/s complex samples, and a 20 µs turnaround. Use `--help` for the sweep and radio parameters. For a B210 or LibreSDR, choose a rate within its [profile limits](world-devices.md), for example `--model libresdr-b220-mini --sample-rate 50000000`. The Python API also exposes tunnel dimensions, antenna height, reflection coefficient, and extra NLOS loss.

```python
from fluxbench.tunnel import Tunnel, simulate_approach

tunnel = Tunnel(width_m=6, bend_radius_m=55)
measurements = simulate_approach(tunnel, start_m=110, end_m=10, snapshots=11)
first = measurements[0]
print(first.measured_rtt_s, first.separation_m, first.range_bias_m)

# Inspect the propagation paths at a given along-tunnel distance.
for path in tunnel.paths(along_m=110, carrier_hz=2.45e9):
    print(path.kind, path.delay_s, path.coefficient)
```

`along_m` measures distance along the tunnel centerline. `separation_m` is the Euclidean antenna separation, which is the chord length in a bend. The geometric comparison RTT is twice the Euclidean separation divided by the speed of light, plus the same turnaround interval. Range bias is the measured RTT after turnaround correction, converted to one-way distance, minus the Euclidean separation. With the default seed, the curved tunnel starts at 92.56 m of Euclidean separation, and the estimator reports about 110.77 m. The direct path reappears between the 40 m and 30 m centerline samples.

## Propagation and timing assumptions

- The straight tunnel includes a direct path and single reflections from the two side walls, floor, and ceiling. The two sides have equal path length and add coherently for centered antennas.
- The curved tunnel models a level circular arc up to 180 degrees. A chord that crosses the inner wall blocks the direct path. While the chord is clear, the model includes outer-wall, floor, and ceiling reflections. Once blocked, the model approximates guided propagation by the centerline arc length with extra attenuation and delayed echoes. The transition is abrupt and the NLOS paths are an engineering approximation.
- At each position, the model applies the reciprocal propagation taps and independent noise to two distinct coded IQ bursts through the existing RF World channel models. Each receiver uses the strongest matched-filter peak and a three-point interpolation for its one-way timestamp offset. The simulated exchange sums those offsets and the programmed turnaround. Unresolved echoes can shift the peak, even in LOS.
- Both front ends apply the selected converter resolutions. The example sets TX full scale to 0 dBm and RX full scale to −46 dBm, disables the device noise generator and uses channel noise only. The estimator always takes the strongest peak. At very low SNR this can produce a false range.
- The simulator holds the geometry fixed during each request and reply. It assumes ideal sample clocks and calibrated turnaround, with no USRP driver, hardware latency, or radio frequency offsets. The noise floor is referenced to the free-space received power at the starting centerline distance. Absolute link performance and tunnel-specific reflection or diffraction losses require measurements or a calibrated propagation model.
