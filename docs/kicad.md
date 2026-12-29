# KiCad schematic import

Use KiCad CLI on a trusted local project. From a checkout, run

```sh
PYTHONPATH=python python3 -m fluxbench.kicad path/to/board.kicad_pro > board.json
```

The Python API is `fluxbench.kicad.load_project(path)`. A project needs a sibling schematic with the same base name. You can also pass the root `.kicad_sch` directly. KiCad resolves subsheets and exports connectivity to a temporary directory. FluxBench reads that data without running simulations, scripts or model directives. Keep all sheets available and inspect `diagnostics` for exporter warnings. The scope is the electrical inventory KiCad exports. It excludes layout, drawing geometry and symbols KiCad omits from the netlist.

- `nets` maps original names to node records including `ref`, `pin` and any KiCad pin attributes. Look up `project["nets"]["+3V3"]` directly. Case, punctuation and paths are significant.
- `components` maps original references to value text, fields, library, symbol, sheet and physical pin-to-net connectivity. Pin numbers remain strings, including alphanumeric identifiers. Duplicate references, nets and conflicting endpoints fail import.
- `mapping` lists every reference exactly once. **Found** means an explicit, recognized Studio model revision and a complete explicit pin assignment agree with the exported pin set. For example, `Fluxbench.Model=fb-d-full-1` and `Fluxbench.Pins=ba` bind terminal a to physical pin 2 and b to pin 1. This verifies the association only. Check the datasheet, numeric parameters and operating limits separately.
- **Similar** means a known revision with incomplete or invalid pin mapping, or a family suggestion from an R, C, L, D or LED symbol. **Missing** includes unknown revisions and unsupported symbols. Neither produces terminal assignments. No pin roles are inferred from the reference, symbol, KiCad simulation fields or node order.

[Studio XML exchange](spice.md) is a separate path for solver-compatible numeric circuits with restricted solver net names. Explicit `Fluxbench.Pins` is required on XML import. For `fb-d-full-1` the value is IS in amperes. N, RS, CJO, M, TT, BV and IBV use the corresponding `Fluxbench.` fields in SI units.

## Reproduce the 20-project acceptance check

The [corpus manifest](../tests/python/kicad_projects.json) records each project's exact source path relative to `usr/share/kicad/demos`, license, expected counts and connectivity digest. All are KiCad Developers' demos from [Debian kicad-demos 9.0.2+dfsg-1](https://deb.debian.org/debian/pool/main/k/kicad/kicad-demos_9.0.2+dfsg-1_all.deb). See the package's `usr/share/doc/kicad-demos/copyright` entries for `demos/*` (GPL-2.0-or-later) and `demos/tiny_tapeout/*` (Apache-2.0). No demo files are bundled. The small XML and numeric unit fixtures are original tests for this repository.

Use Debian KiCad CLI 9.0.2+dfsg-1 on PATH. With the linked package downloaded, run

```sh
echo '9042c2d5b2bb7c2e5bfd0a856a2154c419db9cf134131d97786531f80eaec052  kicad-demos_9.0.2+dfsg-1_all.deb' | sha256sum -c -
dpkg-deb -x kicad-demos_9.0.2+dfsg-1_all.deb /tmp/kicad-projects
export FLUXBENCH_KICAD_DEMOS=/tmp/kicad-projects/usr/share/kicad/demos
python3 tests/python/accept_kicad.py
```

The command fails if the corpus or exporter is unavailable. It checks project files before and after import. For the reference, run `kicad-cli sch export netlist --format kicadxml --output out.xml root.kicad_sch` independently. Read every (reference, value) pair and (net name, reference, pin) triple from the XML, sort the combined tuples, then hash the UTF-8 bytes of Python's `json.dumps(rows, ensure_ascii=False)` with SHA-256. The 20 projects contain 2,532 components, 3,517 nets and 12,198 pin connections. They have no explicit FluxBench pin mappings. This check covers connectivity and unassigned parts, with positive terminal assignments exercised in unit tests.
