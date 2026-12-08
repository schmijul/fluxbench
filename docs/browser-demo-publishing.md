# Publish the browser-only demo

The static `dist/` directory is the same workbench documented in [Getting started](getting-started.md). A Pages deployment lets someone try the Arduino-style digital bench and scalar RF examples with one click, without installing Python, Node.js or a simulator.

This is not a hosted HDL service: FPGA compilation and hardware-connected runs still use the local tools described in the [HDL guide](hdl-and-iq.md). The static deployment publishes only `dist/`; it does not publish the repository's backend, CLI, or native tools. Everything shipped in `dist/` is public after deployment.

## Maintainer checklist

1. After approval, include the workflow in the default branch. It has no push trigger and will not publish by merging alone.
2. In GitHub, choose **Settings → Pages → Build and deployment → Source → GitHub Actions**. Use the repository settings rather than adding a domain or tokens.
3. In **Actions → Publish Fluxbench browser demo**, run the workflow on the default branch. Read the resulting URL from the deployment environment.
4. Open that URL in a fresh desktop and mobile browser. Check that the blank bench loads, then try **Project → Load Arduino Blink**, connect ground, probe D13, start simulation, and confirm HIGH/LOW. The browser does not need the local runner for this.
5. Only after the live check, add `[Try Fluxbench in your browser](ACTUAL_DEPLOYMENT_URL)` immediately below the README introduction, alongside the local guides. Do not add a link that still returns 404.

For local review under a repository URL prefix, serve a clean temporary directory that contains a copy of `dist/` named `fluxbench/`; then open `/fluxbench/`. Do not point the deployment at the repository root.
