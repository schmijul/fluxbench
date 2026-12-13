# Wireless PHY

Open **Tools → Wireless PHY** to try a 20 MHz WLAN frame or a 5G NR synchronization block. The browser runs each experiment in a local worker. No device or network connection is required.

1. Choose **802.11a**. Change the data rate, payload or noise level, then select **Run frame**. Check FCS, the decoded bytes and the equalized constellation.
2. Switch to **5G NR**. Enter a physical cell ID, SSB index and frame number. The receiver searches for synchronization sequences and identifies the cell and block independently. Check the broadcast CRC and recovered frame number.
3. For either waveform, **Channel settings** sets the noise seed, initial delay and optional second path. The delayed path adds a copy at four samples with complex gain 0.34j. SNR refers to mean signal power after this path, before adding noise. Frequency offset rotates the complex samples.
4. Save TX or RX as interleaved little-endian CF32. Open an RX file with **Open I/Q…** to repeat decoding. Raw files have no rate metadata. Choose the waveform first.

## Reading the result

- **FCS passed** means the WLAN payload matched the received CRC-32. **Save payload** writes the decoded bytes without the FCS. Text preview shows the first 200 bytes as UTF-8.
- **CRC passed** means the NR receiver recovered a BCH block with a matching CRC24C. The displayed hex word contains the 24 transport bits including the MIB choice bit. The half-frame flag and lower four system frame number bits travel separately.
- The receiver estimates frequency offset in Hz and frame start in complex samples. EVM uses distances to the nearest ideal symbols, normalized to the RMS magnitude of those decisions. Wrong decisions can still look close to a valid point. Check the integrity indicator as well.
- The resource map shows the nominal allocation for the recovered waveform. Colors identify data, training and pilot regions. In NR, a row groups four adjacent subcarriers. In WLAN, S and L summarize training and H marks L-SIG. The map shows up to 16 payload symbols. The constellation shows up to 4,096 equalized points.
- Imported samples bypass the generator and simulated channel. The project saves generator settings. Keep external files separately.

## Capture requirements

Use a single baseband frame starting within the first 2,048 samples, with its complete training fields or SS block and no more than 262,144 complex samples. The reader accepts CF32, SC16, a supported NumPy array, I/Q CSV, or a matching SigMF pair. SigMF rates must match the selected waveform. Downconvert and resample before import. The estimates below describe unambiguous offset ranges for the estimators. Acquisition can fail before the limits, especially at low SNR.

| Waveform | Sampling | Receiver assumptions |
| --- | --- | --- |
| WLAN | 20 MS/s, 64-point FFT | A complete non-HT OFDM PPDU with CRC-32. Short and long training estimate the offset within ±625 kHz. |
| NR | 3.84 MS/s, 256-point FFT | An isolated FR1 case A block, 15 kHz spacing, 240 bins from −120 to +119, four 18-sample prefixes, Lmax = 8. Prefix correlation resolves offsets within ±7.5 kHz. |

The WLAN chain uses the eight 6–54 Mb/s modes, legacy training, SIGNAL parity and length, scrambling, punctured rate-½ mother code, interleaving, pilots and soft Viterbi decoding. The generator treats user bytes plus the FCS as the PSDU. It adds no MAC header or access procedure. The scrambler starts at 93. The channel seed controls noise only.

The NR chain implements the SS/PBCH subset of 3GPP TS 38.211 and TS 38.212. It uses PSS, SSS, PBCH DM-RS, BCH payload interleaving, scrambling, CRC24C, a (512,56) polar code, repetition to 864 bits, QPSK and successive cancellation decoding. The generator varies SFN and half-frame and sets all other MIB fields to zero. The receiver uses local linear interpolation of DM-RS estimates and rejects missing synchronization or pilot fields. The block is at complex baseband with no carrier-dependent symbol phase. Full cell scheduling, data channels and conformance testing lie outside this experiment.

## Reproducible checks

Run these commands from the repository root with Node.js 22+ and Python 3.9+ in a virtual environment.

```sh
node --test tests/studio/radio.test.mjs
python -m pip install py3gpp==0.6.0
python tests/studio/radio_reference.py
```

The Node suite checks the waveforms, a capture round trip and independent NR reference digests. The Python check uses py3gpp, NumPy and SciPy. A normal pip installation pulls in the dependencies. In an existing minimal environment without the `importlib-resources` backport, the script uses Python’s standard `importlib.resources` module while importing py3gpp.

The script checks every SSB index from 0 to 7, with different physical cell IDs, frame numbers and half-frame flags. It compares all transmitted sample components to an independent NR resource mapper and NumPy IFFT with absolute tolerance 10⁻⁷. It also passes those reference samples to the Studio receiver in Node and checks the recovered metadata and CRC. A successful run prints `8 independent SS/PBCH waveforms matched and decoded`.
