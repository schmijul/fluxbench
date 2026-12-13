# Network analyzer

Use **Tools → Network analyzer** to check how a device, load or fixture changes a signal path. **Import Touchstone** replaces the path. **Add stage → Touchstone** appends a stage or inserts one immediately before a final one-port load. The marker follows a click on either plot.

## Check a splitter with a mismatched termination

For a repeatable example, save this synthetic, reciprocal, resistive splitter as `split.s3p`. The two rows describe 900 and 930 MHz. Each row gives the real and imaginary parts of the nine scattering entries in row order.

```text
# MHz S RI R 50
900 0 0 .5 0 .5 0 .5 0 0 0 .5 0 .5 0 .5 0 0 0
930 0 0 .5 0 .5 0 .5 0 0 0 .5 0 .5 0 .5 0 0 0
```

1. Import the file. Leave **Port in** at 1 and **Port out** at 2. At 915 MHz, port 3 is matched to 50 Ω. S21 is −6.02 dB.
2. Open **Port connections** and set port 3 to **Open**. A reflected wave returns through the splitter. S21 rises to −2.50 dB and S11 becomes −12.04 dB. A short gives −12.04 dB for both.
3. Choose **Load · R + jX** and enter 100 Ω and 0 Ω. The reflection coefficient is 1/3. S21 becomes 7/12, or −4.68 dB.
4. To substitute a measured termination, choose **Matched**, then **Add Touchstone to group** and select its `.s1p` file. For **Port A · 3**, select **Link to B · 1**. The impedance can now vary with frequency. **Match spare ports** clears all links and explicit loads in this group.
5. **Export .s2p** writes the reduced path at the sweep reference. Use **Project → Export studio project** to keep the files and editable links. **Model & limits → Export sweep CSV** saves the displayed measurements.

For a pair of connected two-ports, set **Port in** to A · 1 and **Port out** to B · 2 before linking A · 2 to B · 1. Each port can have one role. Free a linked or terminated port by returning it to **Matched** before making it external. If a pair of external ports has no connecting path, transmission is zero. Use a simple chain of stages for straight cascades.

## Frequency coverage and interpretation

- **Sweep settings → Fit files** chooses the intersection of all file ranges. Processing interpolates real and imaginary components linearly within each range. The marker sets the center frequency for **OFDM lab → Insert RF network**. The data must cover the entire FFT grid. A final one-port load gives reflection only.
- Each file accepts a common positive real reference impedance across its ports. Different files can have different references. Ideal junctions convert between them. The solver eliminates all internally connected waves simultaneously, including repeated reflections. A singular feedback network is rejected. Near a singularity, small input errors may dominate.
- Unused ports terminate in their own file reference. Explicit loads have constant R ≥ 0 and constant X in ohms. Ideal links add no loss or delay. Model cables and fixtures separately using measured S-parameters or line stages.
- **Match at marker** adds an ideal input L-section for the selected frequency. Check the full band after matching. **Invert** de-embeds an invertible two-port in its current orientation. Deep stopbands can amplify fixture errors. For group delay, choose a frequency spacing small enough that adjacent phase differences stay below 180°.
- Touchstone v1 and v2 full S matrices in RI, MA and DB are supported. Limits are 600 kB per file, 1.2 MB combined, 32 ports per group, 24 stages and 2–4,001 sweep points. Equal start and stop yield a single frequency. These linear small-signal calculations assume valid data at the operating point. There is no passivity, large-signal compression or measurement uncertainty model.

## Reproduce the load calculation in Python

Run with the checkout's `python` directory on `PYTHONPATH`. The first file's ports are numbered from 1. Additional files continue the numbering in attachment order, so the first port of a device attached to the splitter has index 4.

```python
from pathlib import Path
from fluxbench import run_network

splitter = dict(type="file", name="split.s3p", data=Path("split.s3p").read_text(),
                input=1, output=2,
                connections=[dict(port=3, kind="load", resistance=100, reactance=0)])
row = run_network(dict(start=915, stop=915, z0=50, stages=[splitter]))[0]
print(row["s"][1], row["il"])  # S21 ≈ [0.58333, 0], insertion loss ≈ 4.68 dB
```

Run `python tests/studio/network_ports_reference.py` with NumPy and scikit-rf to compare 101 frequencies against an independently connected four-port and three-port with two links, unequal real reference impedances and a complex termination.
