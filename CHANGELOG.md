# Changelog

## Unreleased

- Workbench OFDM replay now adds thermal noise with the receiver's noise figure before decoding. The probe reports RX signal power, noise power and SNR even when decoding fails. Previously, a noise-free replay could decode through 105 dB of loss. Cable samples and SC16 exports are unchanged. This replay omits amplifier noise, fading, interference, frequency offset and phase noise. See [OFDM message packets](docs/iq-packet.md).
