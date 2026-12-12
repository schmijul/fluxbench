# Signal flow

Open **Tools → Signal flow** in [Studio](studio.md) or go directly to `studio.html#flow`. The built-in example splits a 62.5 kHz complex tone into two paths. One path adds −6 dB of gain and the other shifts the tone up by 62.5 kHz. At **Sum 4** the two peaks are −12 and −6 dBFS. Select **Noise 5** to see how added noise changes the spectrum. A full-scale complex sinusoid reads 0 dBFS.

## Build a path

1. Choose **New flow** and **Add a source**. Try **Tone**, **Recording** or **OFDM TX**.
2. With the source selected, press **A**, search for *Bandpass* and press Enter. The new block connects to the selected output. Set its center and bandwidth.
3. Choose any block to probe it. Switch between Spectrum, Time, I/Q and Waterfall. Move the pointer across the chart to inspect values. **CSV** and **CF32** save the current window.
4. Choose **Run** to advance through consecutive windows. **Pause** holds the trace and **Restart** returns to the first window. Changing a parameter or selecting a different probe starts again at the first sample.

Drag a block to move it. With keyboard focus on a block, use arrow keys to move, Shift + arrow to move farther and Delete to remove. Tap one output and one input to connect, drag between them, or choose the input from the inspector. Use Escape to cancel an unfinished connection. Select *Disconnected* to remove a cable. Undo restores changes, including **New flow**. On a small screen, pan the diagram on its background or use **Fit** for an overview.

You can split an output across several blocks, add two signals coherently with **Sum** or multiply two complex signals with **Product**. Only blocks feeding the selected probe run. You can leave inputs disconnected while editing. For a graph with disconnected inputs, select an upstream block to inspect its signal. Feedback loops are rejected. Each flow supports 32 blocks.

## Signal sources and timing

- **Simulation** sets one shared sample rate of 1 Hz to 1 GHz and a display window of 64 to 32,768 complex samples, in powers of two.
- **OFDM TX** uses the seeded transmit frame and sample rate configured in OFDM lab. Its presence sets the clock for every block in the diagram. Follow the link on the block to change the frame.
- **Recording** reads bounded slices of SC16, CF32, CSV, NumPy or a SigMF pair with the same parser as I/Q explorer. Select both SigMF files together and match the simulation rate to any rate declared in the metadata. For raw data, supply the recording rate under **Simulation**. All sources begin at sample zero. Align recordings beforehand if their time origins differ.
- Project files preserve settings, block positions, connections and probe selection. To protect local data, the file handles, recording contents and playback position stay out of project files. Reselect recordings after changing tools, reopening a project or undoing an edit.
- Playback advances one window at a time in a browser worker, at up to ten display updates per second. Signal time follows the sample count. Playback speed depends on display and processor performance. This is a simulation with no hardware clock. Playback stops at the window containing the end of the shortest active finite source. The last partial source window is zero-padded. Extra windows to flush long filter or delay tails are omitted.

## Processing details

Frequency shifts, noise generation, FIR history and delay lines continue across window boundaries. A noise seed gives the same complex Gaussian sequence on restart. The 65-tap Hamming bandpass has 32 samples of group delay for a partial passband. The custom FIR accepts up to 256 real coefficients, newest sample first. Initial filter and delay history is zero.

An **FFT** applies a rectangular window and divides by the window length. An **IFFT** reverses that normalization. **Spectrum** on time samples uses a Hann window with coherent-gain correction. The FFT probe shows the actual unwindowed transform, plotted with DC centered. Bin export uses DC first, then positive frequencies, then negative frequencies starting at Nyquist. The marker reports the original array index. FFT total power uses the sum of squared bin magnitudes, which equals time-domain mean squared amplitude under this normalization. Use matching domains for both inputs of a Sum or Product. Insert an IFFT before time-domain filters.

Run the numerical checks with `node --test tests/studio/flow.test.mjs`.
