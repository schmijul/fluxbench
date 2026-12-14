# Instruments

Open **Tools → Instruments**. The first three tabs share one I/Q waveform. **Logic** has its own sample clock and saves a trace for each bus. The project saves generator settings and analysis options. Reselect any external RF recording after opening the project.

## Run a quick check

1. Leave the default 62.5 kHz tone selected. **Spectrum** should show about −3 dBFS mean power. Click the peak, choose **Pin**, then move the cursor to measure a frequency and level difference.
2. Open **Phase noise**. Under **Phase limits & calibration**, try the mask below. The dashed curve shows your limits. The margin is smallest where the trace comes closest to exceeding a limit. A negative margin indicates an exceedance.
3. Switch to **Scope**, choose **Pulse train**, then open **Trigger**. Set **Envelope** and level 0.3. **Next edge** finds the first rising crossing after the cursor. Pin that crossing and advance again to check the period.
4. Switch to **Logic** and click a decoded event to zoom to the clock transitions. **Fit** restores the whole capture.

Example mask in Hz and dBc/Hz, for illustration only

```csv
1000,-90
100000,-105
```

Drag on any plot, or focus it and use the arrow keys to step one bin or sample. Shift moves ten steps. Home and End go to the ends of the record. The signs **−** and **+** zoom around the cursor.

## Waveforms and recordings

Generate 32 through 1,048,576 complex baseband samples. The sources include a continuous tone, two equal tones, a linear chirp, a pulse train and a repeating arbitrary table. Enter one real value or an I,Q pair per line, up to 65,536 characters. The generator applies a voltage gain and independent, repeatable Gaussian phase perturbations in degrees RMS. Two-tone gain refers to the coincident peak. Pulsing gates a continuous carrier. A sample is on when its position in the period is below the requested duty fraction.

**OFDM · TX** and **OFDM · RX** regenerate the saved Signal experiment. For a separate physical measurement choose **I/Q recording**. Load a CSV, little-endian CF32 or SC16, supported NumPy array, or both files in a SigMF pair. Use the actual sample rate. SigMF metadata takes precedence. Captures here must contain 32 through 4,200,000 pairs. For larger captures use the I/Q explorer.

The export menu provides the plotted spectrum or phase curve as CSV, or the full waveform as interleaved CF32, SC16 or I,Q CSV. Reduce the gain before exporting a waveform that would clip in SC16. A complex sinusoid of unit magnitude is 0 dBFS. Scope readings use the complete record, including the final partial FFT block.

## Spectrum and channel measurements

**Resolution** controls a periodic Hann window and successive, non-overlapping FFTs. Short captures use the largest power of two that fits. The spectrum averages complete records in linear power. A positive video bandwidth applies first-order exponential smoothing, starting at the first record and using the FFT duration as the update interval. With sample rate Fs and N points, spacing is Fs/N and equivalent noise bandwidth is 1.5 Fs/N.

The plot shows two-sided density in dBFS/Hz. Integrating a bin-centered unit tone over its complete Hann lobe gives 0 dBFS. **Channel power & ACLR** integrates three equal rectangular bands, counting fractional bin overlap at the edges. Each ACLR is ten times the base-10 logarithm of center power divided by the corresponding adjacent power. Check the center frequency, width and spacing for your signal. A standard may require a different measurement filter.

## Phase noise

Use an isolated continuous carrier with adequate SNR and enough margin from Nyquist for unambiguous phase unwrapping. Each block removes a fitted constant phase and linear slope. The average slope gives the baseband frequency. For small phase modulation the two-sided residual phase density at positive offsets estimates single-sideband L(f). The plot starts at two FFT bins and excludes Nyquist. Zero-amplitude records and residuals above 0.35 radians RMS are rejected. Modulated data, large spurs and phase slips can still bias a reading.

The optional reference correction adds a measured offset in dB across the density curve. Use the known density of a reference minus your measured density under the same conditions. This assumes a flat correction. Instrument noise, clock uncertainty, spurs and frequency dependence require separate checks.

Integrated RMS phase in radians is the square root of twice the sum of the displayed linear densities times bin spacing. Supply the **actual RF carrier** in Hz to convert that result to equivalent RMS timing jitter by dividing by 2π times the carrier frequency. Leave zero to omit timing jitter. Mask limits interpolate in dB against logarithmic offset. Only FFT bins inside the mask range are compared. Exported phase CSV includes corrected density and the limits at those bins. These are engineering estimates. Formal conformance requires calibrated equipment and the specified measurement procedure.

## Logic CSV

Start with sample 0, then give increasing sample indices and binary levels. Rows may be sparse. The last row defines the final sample. Include the final held level even if it did not change. File limit is 128 KiB. The trace export includes only the selected bus pins. Event CSV gives start sample, exclusive end sample, start time in seconds and a decoded label.

| Bus | CSV header | Interpretation |
| --- | --- | --- |
| UART | `sample,RX` | Idle high, 5–9 data bits LSB first, optional even or odd parity and one stop bit. Use at least four samples per bit. |
| SPI | `sample,CS,CLK,MOSI,MISO` | Active-low CS, MSB first, eight-bit words. Choose mode 0 through 3 to match CPOL and CPHA. |
| I²C | `sample,SCL,SDA` | Seven-bit addresses, direction, ACK/NACK, repeated starts and stops. Preserve SDA changes during high SCL for start and stop detection. |

The examples assume ideal binary levels. Analog thresholds, metastability, voltage limits and probe loading require separate measurement. Run `node tests/studio/instruments.test.mjs` to check the generator, spectrum scaling, phase reference, trigger and protocol examples.

## Align a measurement with a trigger

In **Shared time cursor**, enter microseconds from sample zero or move the scope cursor. On OFDM RX, the points and EVM follow the current data symbol. Training and out-of-frame samples have no data constellation. For long frames the preview plots a decimated subset of the points. Enable the window option and switch to Spectrum or Phase noise to analyze one Hann window around that instant. The displayed limits show the actual window after clipping to the ends of the recording. A frequency marker moves independently of the time cursor.

Logic transitions, FPGA events and SCPI readings share **relative seconds**. Establish the common trigger and measure any clock offset before combining records. A static Network analyzer response has no timestamp. Select a network as the Signal path to see its effect on the time-domain OFDM waveform.

```python
from fluxbench import save_events

# fpga_result is one HDLStream result, observation comes from read_meter().
save_events("trigger.json", fpga=fpga_result, offset_ps=-500_000,
            readings=[(0.000032, observation, "V")])
```

Open the file with **Open FPGA or SCPI events**. Select a row to jump to the nearest sample. Negative times are rejected. The signed offset in picoseconds applies only to the FPGA timestamps. SCPI times already use the common trigger. Import up to 2,000 events and 1 MiB per file. Event attachments and cursor position stay local to the instrument view.
