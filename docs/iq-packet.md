# OFDM message packets

[Watch the complete 34-second recording](videos/rf-lab-build.mp4)

![Building a two-radio OFDM link and reading the decoded message](screenshots/rf-lab-build.gif)

1. Open **Lab → Project → New blank bench**. Open **Components**, search for `USRP` and drag a B200mini onto the Workbench. Repeat for the second radio.
2. Select **Connect cable**. Click **TX** on the first radio and **RX** on the second.
3. Enter 1–96 UTF-8 bytes in the Workbench I/Q source and click **Use OFDM packet**. The project saves the generated I/Q in its typed-pair source.
4. Click **Start I/Q**, switch to **Select and move** and select the cable feeding the virtual USRP RX. Once the replay ends, the probe displays the decoded message if the complete sample frame at the RX endpoint passes validation. Choose **Spectrum** to inspect the occupied bins.

To repeat the recording locally with Chromium, install Python Playwright, Pillow, DejaVu Sans and FFmpeg. Run `python scripts/capture-rf-lab.py --executable /usr/bin/chromium` from the repository root. This replaces the MP4 and GIF in the documentation.

## Frame format

Each OFDM symbol contains a 64-point inverse FFT with a 16-sample cyclic prefix. QPSK symbols occupy bins −24 through −1 and +1 through +24, leaving DC and the outer bins empty. The frame carries the ASCII marker `FBO1`, one payload length byte, the UTF-8 payload, and a big-endian CRC-32 over the marker, length, and payload. The encoder pads the last symbol with zeros and quantizes samples to SC16. The decoder uses the replay's sample-zero alignment and assumes scalar gain without phase rotation. It is intended for the modeled Workbench path.

## What the virtual receiver sees

For a completed Workbench replay, the mean power of the transmitted I/Q frame represents the radio's `txPower` in dBm. The probe reports signal power at the RX connector after cable loss, filtering and amplifier gain. The noise floor is thermal noise at 290 K over the replay sample rate in Hz, plus the RX noise figure (default 8 dB). SNR is signal power minus noise power in dB.

The decoder adds the same seeded Gaussian noise as `runIqChannel` (seed 1) to a copy of the endpoint samples. Pausing, redrawing or moving along the cable cannot change the result. The cable trace and its SC16 export contain no receiver noise. This replay assumes exact frame timing and omits amplifier noise, fading, interference, frequency offset and phase noise.

The probe shows a single run with seed 1, so near the decoding limit (about 4 to 11 dB SNR), one “Decoded” result does not mean the link is reliable.

For example, at 0 dBm TX, 1 MS/s and 105 dB cable loss, the simulated signal is −105.0 dBm and noise is −106.0 dBm. The probe shows **No packet decoded at virtual RX** for `ARM UP` at this 1.0 dB SNR.
