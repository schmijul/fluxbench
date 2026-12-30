# Release readiness

This is a distribution test procedure, not authorization to release or a grant
of rights. No project license has been selected. Before public distribution or
licensing to third parties, the maintainer must determine ownership and any
third-party or employer rights, choose license terms, and obtain any necessary
permissions. The bundled notices are unchanged; they are not a project license.
Independent user projects, HDL and reports are not assigned to FluxBench by
this documentation; confirm any contributor or licensing terms separately.

## Version and artifact procedure

1. Set the intended version in `package.json`. Run `node scripts/sync-version.mjs --write` to update committed mirrors (npm lock, Python metadata, SDK and footer). Commit them together. `--check` must pass. Result schema versions are separate and must change if result semantics change; record changes in `CHANGELOG.md`.
2. Install Node 22+ and Python 3.9+ on the build machine. Run `npm ci --ignore-scripts` and ensure setuptools and wheel are installed. Run all relevant tests. Unsupported or unchecked functionality is not evidence of correctness.
3. From an exact clean committed revision, run `python scripts/bundle.py /path/to/empty/output`. This builds the source ZIP, standalone Lab/Studio HTML (no Robotics) and the installable SDK wheel with its bundled runtime. No package is published or tagged by this command.
4. Verify the built artifacts using `python tests/release_install.py /path/to/output`. This checks the source revision and hashes, third-party notices, installs the wheel in a fresh venv outside the checkout, checks package metadata, runs SDK and CLI smoke tests and starts the loopback service. The standalone HTML must also pass `python tests/browser/studio_offline.py /path/to/output/Fluxbench.html --browser chromium` and Firefox with literal `file://` navigation. The in-memory diagnostic is not a substitute.
5. Install the wheel with the actual filename using the platform's Python launcher: `python -m pip install "./fluxbench_local-VERSION-py3-none-any.whl[world]"`; on Windows use a PowerShell-compatible path or the absolute filename. Use a fresh venv and a working directory outside the clone (a source folder named `fluxbench` can confuse imports). Verify with `python -m pip show fluxbench-local` and `python -c "import fluxbench as fb; print(fb.__version__, fb.__file__)"`. `world` installs NumPy; optional native tools have separate requirements.

## Still pending

No tag, package publication, license selection or measured RF hardware profile
is implied. If an approved project license is later added, add consistent
metadata to both distributions and include it in the source/wheel checks. A
blank license field is not a pass. CI matrix configuration does not prove that
Windows/macOS tests have actually run. Feature branches require a pull request
or other explicitly authorized workflow trigger for hosted checks.
