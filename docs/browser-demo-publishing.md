# Publish the browser-only demo

The static `dist/` directory is the same workbench documented in [Getting started](getting-started.md). A Pages deployment lets someone try the Arduino-style digital bench and scalar RF examples with one click, without installing Python, Node.js or a simulator.

This is not a hosted HDL service: FPGA compilation and hardware-connected runs still use the local tools described in the [HDL guide](hdl-and-iq.md). The static deployment publishes only `dist/`; it does not publish the repository's backend, CLI, or native tools. Everything shipped in `dist/` is public after deployment.

## Maintainer checklist

1. Set **Settings → Pages → Build and deployment → Source** to **GitHub Actions**. This requires access to the repository settings.
2. In **Actions → Publish Fluxbench browser demo**, run the workflow on the default branch. Record the deployed commit and copy the URL from the successful `github-pages` deployment.
3. At that URL, start with a fresh browser on desktop and mobile. Load **Project → Load Arduino Blink**, select **Start simulation**, then **Probe D13**. With the return open, D13 should alternate and the LED should stay off. Select **Connect GND to LED K** and restart. The LED should follow D13. Remove the ground connection and restart to reproduce the fault.
4. Add a **Try Fluxbench in your browser** link below the README introduction once the checks pass at the deployment URL.

### Repeat the browser check

Install the test tools in a Python virtual environment. From the repository root, run

```sh
python -m pip install -r tests/browser/requirements.txt
python -m playwright install chromium
python tests/browser/blink_bench.py --browser chromium
```

By default, the test serves only `dist/` under `/fluxbench/` and opens fresh desktop and phone-sized browser contexts. To check a deployed build, append `--url "$DEPLOYED_URL"` using the URL copied in step 2. A physical phone check also covers device touch and scrolling.
