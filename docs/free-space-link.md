# Directional free-space link

Choose **Project → Load free-space link** and start the simulation. Alternatively, use **Open project** with [the example file](../dist/examples/free-space-link.fluxbench.json). The same saved file works in the local Python power-budget runner. It is an ordinary Workbench project, not a radio-specific script.

1. Select **Direct air path**. The coordinates inside the inspector are in meters and independent of where the part is drawn. TX at (0, 0) points along +X (0°); RX at (10, 0) points back at TX (180°). +Y is 90°.
2. Change RX azimuth to 0°. With the two example patterns, turning the receiver away subtracts 25 dB from the budget. Restore 180°, then increase RX X to 20 m: the free-space loss increases by about 6.02 dB.
3. Edit a physical cable's length and attenuation independently. A 3 dB increase in cable loss subtracts another 3 dB from the received level without changing the displayed free-space loss.

**Model:** one direct, far-field, line-of-sight path in the horizontal plane. The front-facing gain, beamwidth, and back attenuation are idealized parameters, not a measured antenna pattern. A beamwidth of 360° means azimuth-independent gain. The [ITU-R P.525](https://www.itu.int/rec/R-REC-P.525-5-202411-I/en) free-space term uses the carrier frequency and separation. Effective TX and RX gains are applied separately from that term; the adjacent electrical cables have their own losses. There is no near-field, polarization, elevation, reflection, noise, hardware transmission, or I/Q waveform in this power-budget calculation.
