"""Check the exact distribution and use the SDK and loopback service outside the source tree."""
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import venv
from zipfile import ZipFile


def verify(directory, revision):
    manifest = json.loads((directory / "manifest.json").read_text())
    assert manifest["format"] == "fluxbench.bundle.v1" and manifest["revision"] == revision
    wheel = "fluxbench_local-" + manifest["version"] + "-py3-none-any.whl"
    assert set(manifest["files"]) == {"Fluxbench.html", "Fluxbench-Source.zip", wheel}
    expected = "".join(hashlib.sha256((directory / f).read_bytes()).hexdigest() + "  " + f + "\n"
                       for f in sorted([*manifest["files"], "manifest.json"]))
    assert (directory / "SHA256SUMS").read_text() == expected
    for name, metadata in manifest["files"].items():
        payload = (directory / name).read_bytes()
        assert len(payload) == metadata["bytes"]
        assert hashlib.sha256(payload).hexdigest() == metadata["sha256"]
    notices = ("THIRD_PARTY_NOTICES.txt", "robotics/vendor/THREE-LICENSE.txt")
    root = Path(__file__).resolve().parents[1]
    html = (directory / "Fluxbench.html").read_text()
    assert "Robotics and the Three.js bundle are not included." in html
    assert "Bundled license information:" not in html  # no Three.js bundle
    with ZipFile(directory / "Fluxbench-Source.zip") as archive:
        assert archive.testzip() is None
        assert archive.comment.decode() == revision
        for notice in notices:
            assert archive.read("fluxbench/dist/" + notice) == (root / "dist" / notice).read_bytes()
        assert "fluxbench/dist/robotics/vendor/three-robotics.mjs" in archive.namelist()
    with ZipFile(directory / wheel) as archive:
        for notice in notices:
            assert archive.read("fluxbench/_runtime/dist/" + notice) == (root / "dist" / notice).read_bytes()
        assert "fluxbench/_runtime/dist/robotics/vendor/three-robotics.mjs" in archive.namelist()
    with tempfile.TemporaryDirectory() as work:
        venv.create(work, with_pip=True)
        executable = Path(work) / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
        env = dict(os.environ)
        for key in ("PYTHONPATH", "NODE_PATH", "PYTHONHOME"):
            env.pop(key, None)
        def run(*command):
            return subprocess.check_output(command, cwd=work, text=True, timeout=100, env=env)
        run(executable, "-I", "-m", "pip", "install", "--no-deps", "--no-index", directory / wheel)
        run(executable, "-I", "-c", SMOKE, manifest["version"])
        assert "metrics" in json.loads(run(executable.parent / ("fluxbench-studio.exe" if os.name == "nt" else "fluxbench-studio"), "ofdm"))
        assert "suite" in run(executable.parent / ("fluxbench.exe" if os.name == "nt" else "fluxbench"), "verify", "--help")
    print("Passed manifest, source ZIP, clean SDK, CLI and loopback service", revision)


SMOKE = """
from http.client import HTTPConnection
from importlib.metadata import metadata
import os
from pathlib import Path
import subprocess
import sys
from urllib.parse import urlsplit
import fluxbench as fb
from fluxbench.runtime import runtime_root
assert fb.__version__ == sys.argv[1]
assert metadata("fluxbench-local")["Version"] == sys.argv[1]
# Windows may pass an 8.3 alias for the temporary directory to venv.
assert Path(sys.prefix).resolve(strict=True) in runtime_root().resolve(strict=True).parents
assert fb.run_radio(dict(mode="nr-pusch", bandwidth=5, mcs=4, blocks=1, data="Test"))["measurement"]["valid"]
assert fb.run_ofdm()["metrics"]["bits"] > 0
assert callable(fb.run_5g_session) and callable(fb.align_independent)
with subprocess.Popen([Path(sys.executable).parent / ("fluxbench-local.exe" if os.name == "nt" else "fluxbench-local"), "--port", "0", "--exit-on-stdin-end"],
                      stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True) as server:
    try:
        server.stdout.readline()
        url = server.stdout.readline().strip()
        assert urlsplit(url).hostname == "127.0.0.1"
        client = HTTPConnection("127.0.0.1", urlsplit(url).port, timeout=10)
        client.request("GET", "/studio.html")
        response = client.getresponse()
        assert response.status == 200 and b"Fluxbench" in response.read()
        client.close()
        client = HTTPConnection("127.0.0.1", urlsplit(url).port, timeout=10)
        client.request("GET", "/THIRD_PARTY_NOTICES.txt")
        response = client.getresponse()
        assert response.status == 200 and b"Three.js 0.180.0" in response.read()
        assert response.getheader("Content-Type") == "text/plain; charset=utf-8"
        client.close()
        client = HTTPConnection("127.0.0.1", urlsplit(url).port, timeout=10)
        client.request("GET", "/robotics/vendor/THREE-LICENSE.txt")
        response = client.getresponse()
        assert response.status == 200 and b"The MIT License" in response.read()
        assert response.getheader("Content-Type") == "text/plain; charset=utf-8"
        client.close()
        assert fb.capabilities(url=url)["engines"]["network"]["available"]
        assert fb.run_job("network", {}, url=url) == fb.run_network()
    finally:
        # On Windows the console launcher and Node have different PIDs.
        # Wait for the process holding the pipes before removing the venv.
        server.stdin.close()
        server.stdout.read()
        assert server.wait(timeout=10) == 0
"""


if __name__ == "__main__":
    if not __debug__:
        sys.exit("Enable assertions for distribution verification.")
    verify(Path(sys.argv[1]).resolve(), subprocess.check_output(
        ["git", "rev-parse", "HEAD"], cwd=Path(__file__).resolve().parents[1], text=True).strip())
