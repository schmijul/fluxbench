"""Prepare and run the fixed stock UHD virtual-device round trip locally."""
import argparse
import base64
import cmath
from hashlib import file_digest, sha256
import json
import math
import os
from pathlib import Path
import platform
import shutil
import struct
import subprocess
import sys
import tempfile

HERE = Path(__file__).resolve().parent
PINS = json.loads((HERE / "pins.json").read_text())
LIB = "usr/lib/x86_64-linux-gnu"
EXAMPLES = "usr/libexec/uhd/examples"
FIXED_ARGS = ("--args", "type=soapy,driver=fluxbench,serial=FLUXBENCH-VIRTUAL-1",
              "--type", "short", "--rate", "1000000", "--freq", "915000000", "--spb", "256")
FILES = {"tx": f"sysroot/{EXAMPLES}/tx_samples_from_file",
         "rx": f"sysroot/{EXAMPLES}/rx_samples_to_file",
         "uhd": f"sysroot/{LIB}/libuhd.so.4.8.0",
         "bridge": f"sysroot/{LIB}/uhd/modules/libsoapySupport.so"}
SOURCE_BASE = "https://github.com/EttusResearch/uhd/blob/v4.8.0.0/host/examples/"
INPUT_HASH = "6024da0705f1fd9eecd9f1ca6a69780bda004aad716c49710ce36b6e242e6bd5"
RUNTIME_SCHEMA = 2
RUN_SECONDS = 8


class Unavailable(RuntimeError):
    """Runtime is absent, invalid, or cannot establish isolation."""


def digest(path):
    with path.open("rb") as f:
        return file_digest(f, "sha256").hexdigest()


def command(argv, *, seconds=RUN_SECONDS, cwd=None, download=False):
    """No shell, closed stdin, bounded diagnostics, no inherited tool configuration."""
    env = {"PATH": "/usr/bin:/bin", "LC_ALL": "C"}
    if download:  # Opt-in prepare only: allow the host's configured HTTPS proxy.
        for key in ("HTTPS_PROXY", "https_proxy", "ALL_PROXY", "all_proxy", "NO_PROXY", "no_proxy"):
            if key in os.environ:
                env[key] = os.environ[key]
    with tempfile.TemporaryFile() as logs:
        completed = subprocess.run([str(x) for x in argv], cwd=cwd, env=env,
                                   stdin=subprocess.DEVNULL, stdout=logs,
                                   stderr=subprocess.STDOUT, timeout=seconds)
        if completed.returncode:
            logs.seek(0)
            tail = logs.read(1200).decode(errors="replace").strip()
            raise Unavailable(f"{Path(argv[0]).name} exited {completed.returncode}: {tail}")
        logs.seek(0)
        return logs.read(1024).decode(errors="replace")


def require_platform():
    if not sys.platform.startswith("linux") or platform.machine() != "x86_64":
        raise Unavailable("This fixed runtime supports Debian 13 on Linux x86_64 only.")
    facts = platform.freedesktop_os_release()
    if facts.get("ID") != "debian" or facts.get("VERSION_ID") != "13":
        raise Unavailable("This fixed runtime requires Debian 13 (trixie).")


def prepare(target, package_cache=None):
    """Stage atomically; system packages and an existing runtime are never changed."""
    require_platform()
    if target.exists() or target.is_symlink() or not target.parent.is_dir():
        raise Unavailable("Choose a new runtime directory with an existing parent directory.")
    with tempfile.TemporaryDirectory(prefix=".fluxbench-uhd-prep-", dir=target.parent) as tmp:
        temp = Path(tmp)
        stage = temp / "runtime"
        stage.mkdir()
        (stage / "sysroot").mkdir()
        (stage / "plugins").mkdir()
        for row in PINS["packages"]:
            package = temp / row["file"]
            if package_cache is not None:
                shutil.copyfile(package_cache / row["file"], package)
            else:
                for url in (f"https://deb.debian.org/debian/{row['path']}",
                            f"https://snapshot.debian.org/file/{row['snapshotSha1']}"):
                    try:
                        command(["/usr/bin/curl", "--disable", "--proto", "=https", "--proto-redir", "=https",
                                 "--fail", "--silent", "--show-error", "--location", "--max-filesize",
                                 "50000000", url, "--output", package], seconds=90, download=True)
                        break
                    except Unavailable:
                        continue
            if not package.is_file() or digest(package) != row["sha256"]:
                raise Unavailable(f"Debian package does not match the SHA-256 lock: {row['file']}")
            command(["/usr/bin/dpkg-deb", "-x", package, stage / "sysroot"], seconds=30)
        library = stage / "sysroot" / LIB
        driver = stage / "plugins/libfluxbenchVirtual.so"
        command(["/usr/bin/g++", "-std=c++17", "-Wall", "-Wextra", "-Werror", "-O2",
                 "-shared", "-fPIC", HERE / "virtual_device.cpp", "-I", stage / "sysroot/usr/include",
                 "-L", library, "-lSoapySDR", "-o", driver], seconds=60)
        timing = stage / "timing-check"
        command(["/usr/bin/g++", "-std=c++17", "-Wall", "-Wextra", "-Werror", "-O2",
                 HERE / "timing_check.cpp", "-I", stage / "sysroot/usr/include",
                 "-L", library, "-Wl,-rpath-link," + str(library), "-luhd", "-o", timing], seconds=90)
        stamp = {"schemaVersion": RUNTIME_SCHEMA, "driver": digest(driver),
                 "source": digest(HERE / "virtual_device.cpp"), "pins": digest(HERE / "pins.json"),
                 "timing": digest(timing), "timingSource": digest(HERE / "timing_check.cpp")}
        (stage / "runtime.json").write_text(json.dumps(stamp) + "\n")
        verify_manifest(stage)
        if target.exists() or target.is_symlink():
            raise Unavailable("The runtime destination appeared during preparation.")
        stage.rename(target)


def verify_manifest(runtime):
    stamp_file = runtime / "runtime.json"
    if not stamp_file.is_file():
        raise Unavailable("No prepared virtual UHD runtime. Run 'prepare' first.")
    stamp = json.loads(stamp_file.read_text())
    if (not isinstance(stamp, dict) or stamp.get("schemaVersion") != RUNTIME_SCHEMA or
        stamp.get("pins") != digest(HERE / "pins.json") or
        stamp.get("source") != digest(HERE / "virtual_device.cpp") or
        stamp.get("driver") != digest(runtime / "plugins/libfluxbenchVirtual.so") or
        stamp.get("timingSource") != digest(HERE / "timing_check.cpp") or
        stamp.get("timing") != digest(runtime / "timing-check")):
        raise Unavailable("Virtual UHD runtime differs from this checkout; prepare a new directory.")
    for name, file in FILES.items():
        if digest(runtime / file) != PINS["executables"][name]:
            raise Unavailable(f"Pinned UHD {name} has unexpected bytes.")


def jail(runtime, directory):
    # Separate network namespace first, with no veth. Minimal fresh /dev,
    # no sysfs, no host sockets, no home, and only the run directory writable.
    return ["/usr/bin/unshare", "--user", "--map-root-user", "--net", "--",
            "/usr/bin/bwrap", "--unshare-pid", "--unshare-ipc", "--new-session",
            "--die-with-parent", "--cap-drop", "ALL", "--clearenv",
            "--ro-bind", "/usr", "/usr", "--symlink", "usr/bin", "/bin",
            "--symlink", "usr/lib", "/lib", "--symlink", "usr/lib64", "/lib64",
            "--tmpfs", "/usr/local", "--dev", "/dev", "--proc", "/proc",
            "--ro-bind", runtime, "/flux-runtime", "--bind", directory, "/run",
            "--chdir", "/run", "--setenv", "LC_ALL", "C", "--setenv", "PATH", "/usr/bin:/bin",
            "--setenv", "LD_LIBRARY_PATH", f"/flux-runtime/sysroot/{LIB}",
            "--setenv", "UHD_MODULE_PATH", f"/flux-runtime/sysroot/{LIB}/uhd/modules",
            "--setenv", "SOAPY_SDR_PLUGIN_PATH", "/flux-runtime/plugins",
            "--setenv", "UHD_LOG_CONSOLE_LEVEL", "warning",
            "--setenv", "FLUXBENCH_RUN_DIR", "/run", "--",
            "/usr/bin/prlimit", "--fsize=16777216", "--cpu=6", "--nofile=128", "--"]


def verify_isolation(runtime, directory):
    # Fail closed before any UHD executable launches; exact same wrapper.
    netns = Path("/proc/self/ns/net").readlink()
    command([*jail(runtime, directory), "/bin/sh", "-ec",
             'test ! -e /dev/bus/usb && test ! -e /sys/bus/usb && '
             'test ! -e /run/docker.sock && test "$(grep -c : /proc/net/dev)" = 1 && '
             'grep -q "^[[:space:]]*lo:" /proc/net/dev && '
             'test "$(readlink /proc/self/ns/net)" != "$1"', "isolation-check", netns])


def metadata():
    return {"schemaVersion": 1, "backend": "stock-uhd-4.8-virtual",
            "device": "FLUXBENCH-VIRTUAL-1", "sampleRate": 1_000_000, "samples": 2048,
            "sourceUrl": SOURCE_BASE + "tx_samples_from_file.cpp",
            "rxSourceUrl": SOURCE_BASE + "rx_samples_to_file.cpp",
            "virtualOnly": True, "name": "Ettus UHD stock file round trip",
            "command": ("tx_samples_from_file → FLUXBENCH-VIRTUAL-1\n"
                        "rx_samples_to_file ← FLUXBENCH-VIRTUAL-1")}


def fit_tone(raw, frequency):
    pairs = list(struct.iter_unpack("<hh", raw))[100:1100]
    value = sum(complex(i, q) * cmath.exp(-2j * math.pi * frequency * k / 1e6)
                for k, (i, q) in enumerate(pairs))
    return 20 * math.log10(abs(value) / (32768 * len(pairs)))


def find_node():
    node = shutil.which("node")
    if not node:
        raise Unavailable("Node.js 22+ is required for the fixed SC16 fixture and filter.")
    version = command([node, "--version"]).strip()
    if not version.startswith("v") or int(version[1:].split(".", 1)[0]) < 22:
        raise Unavailable("Node.js 22+ is required for the fixed SC16 fixture and filter.")
    return node


def execute(runtime, node):
    with tempfile.TemporaryDirectory(prefix="fluxbench-virtual-uhd-") as tmp:
        run = Path(tmp)
        wrapped = jail(runtime, run)
        verify_isolation(runtime, run)
        command([node, HERE / "route.mjs", run, "fixture"])
        input_bytes = (run / "input.sc16").read_bytes()
        if sha256(input_bytes).hexdigest() != INPUT_HASH:
            raise Unavailable("Bundled I/Q fixture differs from the verified example.")
        tx = f"/flux-runtime/{FILES['tx']}"
        rx = f"/flux-runtime/{FILES['rx']}"
        command([*wrapped, tx, *FIXED_ARGS, "--file", "input.sc16"])
        capture = (run / "tx-wire.sc16").read_bytes()
        if capture != input_bytes:
            raise Unavailable("Stock TX capture did not match the input.")
        wire = run / "rx-wire.sc16"
        wire.write_bytes(capture)

        def receive(name):
            command([*wrapped, rx, *FIXED_ARGS, "--file", name, "--nsamps", "2048",
                     "--setup", "0", "--skip-lo"])
            return (run / name).read_bytes()

        bypass = receive("bypass.sc16")
        if bypass != capture:
            raise Unavailable("Stock RX bypass failed the byte comparison.")
        command([node, HERE / "route.mjs", run, "filter"])
        filtered = receive("filtered.sc16")
        if filtered == capture or len(filtered) != len(capture) or filtered != wire.read_bytes():
            raise Unavailable("Stock RX did not read the shared model's filtered bytes.")
        losses = [round(fit_tone(capture, f) - fit_tone(filtered, f), 3) for f in (20_000, 220_000)]
        if abs(losses[0]) > 0.15 or losses[1] - losses[0] < 40:
            raise Unavailable("The fixed digital filter response fell outside its verified range.")
        encode = lambda a: base64.b64encode(a).decode("ascii")
        hash_bytes = lambda a: sha256(a).hexdigest()
        return {**metadata(), "available": True, "bypassBitExact": True,
                "capture": encode(capture), "filteredCapture": encode(filtered),
                "captureSha256": hash_bytes(capture), "bypassSha256": hash_bytes(bypass),
                "rxSha256": hash_bytes(filtered), "passLossDb": losses[0], "stopLossDb": losses[1]}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--runtime", required=True, type=Path)
    parser.add_argument("action", choices=("prepare", "status", "run", "timing-check"))
    parser.add_argument("--package-cache", type=Path, help="Local .deb files for offline prepare only.")
    args = parser.parse_args()
    if args.package_cache is not None and args.action != "prepare":
        parser.error("--package-cache is only for prepare")
    try:
        # Keep the caller-named leaf intact: prepare must not follow a symlink.
        target = args.runtime.expanduser()
        runtime = target.parent.resolve() / target.name
        if args.action == "prepare":
            prepare(runtime, args.package_cache)
        require_platform()
        verify_manifest(runtime)
        node = find_node()
        if args.action == "run":
            result = execute(runtime, node)
        elif args.action == "timing-check":
            with tempfile.TemporaryDirectory(prefix="fluxbench-uhd-time-") as tmp:
                directory = Path(tmp)
                verify_isolation(runtime, directory)
                proof = command([*jail(runtime, directory), "/flux-runtime/timing-check"])
            result = {**metadata(), "available": True, "timingVerified": True, "proof": proof.strip()}
        else:
            with tempfile.TemporaryDirectory(prefix="fluxbench-uhd-check-") as tmp:
                wrapped = jail(runtime, Path(tmp))
                verify_isolation(runtime, Path(tmp))
                for name in ("tx", "rx", "bridge"):
                    command([*wrapped, "/lib64/ld-linux-x86-64.so.2", "--list",
                             f"/flux-runtime/{FILES[name]}"])
            result = {**metadata(), "available": True}
    except (OSError, ValueError, Unavailable, subprocess.SubprocessError) as err:
        print(json.dumps({"schemaVersion": 1, "available": False, "error": str(err)}))
        return 2
    print(json.dumps(result, separators=(",", ":"), allow_nan=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
