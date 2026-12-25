"""Build the English offline app and matching local SDK from one committed revision."""
import argparse
import hashlib
import json
import os
import platform
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
RUNTIME = ("package.json", "dist", "native", "cli", "scripts", "examples")


def run(*args, cwd=ROOT, **kwargs):
    return subprocess.check_output(args, cwd=cwd, text=True, **kwargs).strip()


def sha256(file):
    return hashlib.sha256(file.read_bytes()).hexdigest()


def dependencies(tree):
    """Stop when the locked build or optional firmware dependencies change license."""
    records = []
    for path in ("package-lock.json", "native/sil/package-lock.json"):
        for package, record in json.loads((tree / path).read_text())["packages"].items():
            if not package:
                continue
            if record.get("license") != "MIT" or not record.get("integrity", "").startswith("sha512-"):
                raise ValueError(f"Review license and integrity of {package} in {path}")
            records.append(dict(package=package.removeprefix("node_modules/"), version=record["version"],
                                license=record["license"], lock=path, bundled=(path == "package-lock.json" and package == "node_modules/three")))
    return records


def build(dest):
    revision = run("git", "rev-parse", "HEAD")
    if run("git", "status", "--porcelain", "--untracked-files=no"):
        raise ValueError("Commit or set aside tracked changes before building a release.")
    run("node", "scripts/sync-version.mjs", "--check")
    dest.mkdir(parents=True, exist_ok=True)
    if any(dest.iterdir()):
        raise ValueError("Choose an empty output directory to preserve previous builds.")
    source = dest / "Fluxbench-Source.zip"
    run("git", "archive", "--format=zip", "--prefix=fluxbench/", "-o", source, revision)
    with tempfile.TemporaryDirectory() as work:
        with ZipFile(source) as files:
            files.extractall(work)
        tree = Path(work) / "fluxbench"
        env = dict(os.environ, NODE_PATH=str(ROOT / "node_modules"),
                   SOURCE_DATE_EPOCH=run("git", "log", "-1", "--format=%ct", revision))
        package = json.loads((tree / "package.json").read_text())
        version = package["version"].replace("-dev.", ".dev")
        expected = package["devDependencies"]["esbuild"]
        if run("node", "-p", "require('esbuild').version", cwd=tree, env=env) != expected:
            raise ValueError("Run npm ci to install the pinned offline compiler.")
        locks = dependencies(tree)
        notice = tree / "dist/robotics/vendor/THREE-LICENSE.txt"
        upstream_notice = ROOT / "node_modules/three/LICENSE"
        if not notice.is_file() or notice.read_bytes() != upstream_notice.read_bytes():
            raise ValueError("Bundled Three.js notice does not match the installed pinned dependency.")
        if not (tree / "dist/THIRD_PARTY_NOTICES.txt").is_file():
            raise ValueError("Missing distribution notice inventory.")
        run("node", "scripts/build-offline.mjs", dest / "Fluxbench.html", cwd=tree, env=env)
        project = tree / "python"
        runtime = project / "fluxbench" / "_runtime"
        runtime.mkdir()
        for name in RUNTIME:
            shutil.move(tree / name, runtime / name)
        run(sys.executable, "-m", "pip", "wheel", "--no-build-isolation", "--no-deps", "--no-index",
            "--wheel-dir", dest, ".", cwd=project, env=env)
        wheel = next(dest.glob("*.whl"))
        with ZipFile(wheel) as files:
            missing = {p.relative_to(project).as_posix() for p in runtime.rglob("*") if p.is_file()} - set(files.namelist())
            if missing or not wheel.name.startswith(f"fluxbench_local-{version}-"):
                raise ValueError(f"Runtime files or SDK version mismatch: {sorted(missing)}")
    files = {f.name: dict(bytes=f.stat().st_size, sha256=sha256(f)) for f in sorted(dest.iterdir())}
    manifest = dict(format="fluxbench.bundle.v1", revision=revision, version=version, files=files,
                    dependencies=locks, node=run("node", "--version"), platform=platform.platform(), python=platform.python_version())
    (dest / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n")
    (dest / "SHA256SUMS").write_text("".join(f"{sha256(file)}  {file.name}\n" for file in sorted(dest.iterdir())))
    print("Built", revision, "in", dest)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    build(parser.parse_args().directory.resolve())
