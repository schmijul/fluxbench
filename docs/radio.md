# Wireless PHY

Open **Tools → Wireless PHY** to try a 20 MHz WLAN frame, 5G NR synchronization block or shared-channel slot. The browser runs each experiment in a local worker. No device or network connection is required.

1. Choose **802.11a**. Change the data rate, payload or noise level, then select **Run frame**. Check FCS, the decoded bytes and the equalized constellation.
2. Switch to **5G NR**. Enter a physical cell ID, SSB index and frame number. The receiver searches for synchronization sequences and identifies the cell and block independently. Check the broadcast CRC and recovered frame number.
3. For each waveform, **Channel settings** sets the noise seed, initial delay and optional second path. The delayed path adds a copy at four samples with complex gain 0.34j. SNR refers to mean signal power after this path, before adding noise. Frequency offset rotates the complex samples.
4. Save TX or RX as interleaved little-endian CF32. Open an RX file with **Open I/Q…** to repeat decoding. Raw files have no rate metadata. Choose the waveform first.

## Reading the result

- **FCS passed** means the WLAN payload matched the received CRC-32. **Save payload** writes the decoded bytes without the FCS. Text preview shows the first 200 bytes as UTF-8.
- For **SS/PBCH**, **CRC passed** means the NR receiver recovered a BCH block with a matching CRC24C. The displayed hex word contains the 24 transport bits including the MIB choice bit. The half-frame flag and lower four system frame number bits travel separately.
- The receiver estimates frequency offset in Hz and frame start in complex samples. EVM uses distances to the nearest ideal symbols, normalized to the RMS magnitude of those decisions. Wrong decisions can still look close to a valid point. Check the integrity indicator as well.
- The resource map shows the nominal allocation for the recovered waveform. Colors identify data, training and pilot regions. In SS/PBCH, a row groups four adjacent subcarriers. In shared-channel modes, each row covers one PRB. In WLAN, S and L summarize training and H marks L-SIG. The map shows up to 16 payload symbols. The constellation shows up to 4,096 equalized points.
- Imported samples bypass the generator and simulated channel. The project saves generator settings. Keep external files separately.

## Capture requirements

Use a single baseband frame starting within the first 2,048 samples, with its complete training fields or SS block and no more than 262,144 complex samples. The reader accepts CF32, SC16, a supported NumPy array, I/Q CSV, or a matching SigMF pair. SigMF rates must match the selected waveform. Downconvert and resample before import. The estimates below describe unambiguous offset ranges for the estimators. Acquisition can fail before the limits, especially at low SNR.

| Waveform | Sampling | Receiver assumptions |
| --- | --- | --- |
| WLAN | 20 MS/s, 64-point FFT | A complete non-HT OFDM PPDU with CRC-32. Short and long training estimate the offset within ±625 kHz. |
| NR | 3.84 MS/s, 256-point FFT | An isolated FR1 case A block, 15 kHz spacing, 240 bins from −120 to +119, four 18-sample prefixes, Lmax = 8. Prefix correlation resolves offsets within ±7.5 kHz. |

The WLAN chain uses the eight 6–54 Mb/s modes, legacy training, SIGNAL parity and length, scrambling, punctured rate-½ mother code, interleaving, pilots and soft Viterbi decoding. The generator treats user bytes plus the FCS as the PSDU. It adds no MAC header or access procedure. The scrambler starts at 93. The channel seed controls noise only.

The NR chain implements the SS/PBCH subset of 3GPP TS 38.211 and TS 38.212. It uses PSS, SSS, PBCH DM-RS, BCH payload interleaving, scrambling, CRC24C, a (512,56) polar code, repetition to 864 bits, QPSK and successive cancellation decoding. The generator varies SFN and half-frame and sets all other MIB fields to zero. The receiver uses local linear interpolation of DM-RS estimates and rejects missing synchronization or pilot fields. The block is at complex baseband with no carrier-dependent symbol phase. Full cell scheduling, data channels and conformance testing lie outside this experiment.

## Decode a shared-channel slot

Choose **5G NR · PDSCH** for downlink or **5G NR · PUSCH** for uplink. Both modes use a known full-band grant. Try 5 MHz and MCS 4, then 20 MHz and MCS 20. Both use a single layer. The first uses QPSK and base graph 2. The second uses 64-QAM and segmented base graph 1.

1. Open **Known grant** to change C-RNTI, slot, redundancy version or the number of blocks (1–16). Choose RV 0 for an initial transmission. Other versions select different portions of the codeword and may require HARQ combining, which the single-slot receiver omits.
2. Enter UTF-8 test data or leave the field blank for a seeded binary payload. Text is zero-padded to the grant size. Choose **Run frame**. Plots, downloaded samples, payload and the CRC verdict describe the first block. The statistics cover all trials.
3. **Save payload** appears only after LDPC convergence and a successful integrity check. BLER counts failed blocks, including failed synchronization. BER uses only simulated blocks with recovered bit decisions. A capture contains no transmitted reference bits. A single block does not estimate long-run error probability reliably.
4. To replay a slot, select its grant before **Open I/Q…**. The first complete slot must start within 2,048 samples. For full protocol sessions choose **5G session** instead.

| Carrier | PRBs | Sample rate | FFT | Samples per slot |
| --- | --- | --- | --- | --- |
| 5 MHz | 25 | 7.68 MS/s | 512 | 7,680 |
| 20 MHz | 106 | 30.72 MS/s | 2,048 | 30,720 |

The link models use 15 kHz spacing with normal cyclic prefixes, one full 14-symbol slot, CP-OFDM, type-A mapping and type-1 DM-RS in symbols 2 and 11. Both CDM groups are reserved in each pilot symbol. One port uses the even tones. The grant spans every PRB from the start of the carrier grid. PCI supplies both scrambling identities and nSCID is zero. There is no hopping, transform precoding, PTRS or UCI multiplexing. With these settings the uplink and downlink use the same coding, scrambling and grid equations for matching inputs. Each additional trial repeats the configured slot with a fresh noise seed. A blank payload also changes each trial.

The shared-channel encoder follows TS 38.214 table 5.1.3.1-1 and section 5.1.3.2, TS 38.212 transport CRC16/CRC24A, code block CRC24B, BG1/BG2 LDPC and full-buffer rate matching. The receiver uses CP-based synchronization within ±7.5 kHz, pilot interpolation, max-log demapping and up to 16 normalized min-sum iterations. Error rates outside this profile do not establish device performance or standard conformance.

### Python

```python
from fluxbench.radio import run_radio

settings = dict(mode="nr-pusch", bandwidth=20, mcs=12, blocks=3, seed=42)
result = run_radio(settings, traces=True)
print(result["statistics"])
capture = run_radio(settings, capture=result["rx"])
assert capture["measurement"]["valid"]
```

A Studio v1 or v2 project with saved radio settings is also accepted. Use `nr-pdsch`, `nr-pusch`, `nr` (SS/PBCH) or `wlan`. With traces enabled, the response includes the first frame's complex samples and equalized points. A failed acquisition returns a failure message and no measurement.

## Reproducible checks

Run these commands from the repository root with Node.js 22+ and Python 3.9+ in a virtual environment.

```sh
node --test tests/studio/radio.test.mjs tests/studio/radio-link.test.mjs
python -m pip install py3gpp==0.6.0
python tests/studio/radio_reference.py
python tests/studio/radio_link_reference.py
```

The Node suite checks the waveforms, a capture round trip and independent NR reference digests. The Python check uses py3gpp, NumPy and SciPy. A normal pip installation pulls in the dependencies. In an existing minimal environment without the `importlib-resources` backport, the script uses Python’s standard `importlib.resources` module while importing py3gpp.

The script checks every SSB index from 0 to 7, with different physical cell IDs, frame numbers and half-frame flags. It compares all transmitted sample components to an independent NR resource mapper and NumPy IFFT with absolute tolerance 10⁻⁷. It also passes those reference samples to the Studio receiver in Node and checks the recovered metadata and CRC. A successful run prints `8 independent SS/PBCH waveforms matched and decoded`.

The shared-channel reference test compares every transmitted sample to four independent NumPy waveforms within 10⁻⁷ and decodes each reference payload byte for byte. It uses py3gpp 0.6.0 for transport coding, PDSCH data and PDSCH pilots. For PUSCH the independent mapper uses the py3gpp PRBS and modulation primitives with the configured UL grant. This covers the stated CP-OFDM subset. It does not exercise a second complete UE stack.
