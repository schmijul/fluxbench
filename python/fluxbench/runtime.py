"""Locate the bundled Studio runtime or use an explicit source checkout."""
import os
from pathlib import Path
import shutil
import subprocess
import sys


def runtime_root(repo_root=None):
    if repo_root is not None:
        return Path(repo_root).expanduser().resolve()
    here = Path(__file__).resolve()
    bundled = here.parent / "_runtime"
    return bundled if bundled.is_dir() else here.parents[2]


def main():
    node = shutil.which("node")
    if not node or int(subprocess.check_output([node, "-p", "process.versions.node.split('.')[0]"])) < 22:
        sys.exit("Install Node.js 22 or later to run the local service.")
    server = runtime_root() / "scripts" / "serve-fpga.mjs"
    if not server.is_file():
        sys.exit("Install the Fluxbench distribution wheel or use the source checkout.")
    os.environ["FLUXBENCH_PYTHON"] = sys.executable
    os.execv(node, [node, str(server), *sys.argv[1:]])
