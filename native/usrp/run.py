"""Prepare and run the offline UHD virtual device with stock or local C++ clients."""
import argparse
import base64
import cmath
from hashlib import file_digest, sha256
import json
import math
import os
from pathlib import Path
import platform
import selectors
import shutil
import signal
import stat
import struct
import subprocess
import sys
import tempfile
import time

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


# This local opt-in accepts developer-owned input, not untrusted uploads.
SOURCE_LIMIT = 64 * 1024
CLIENT_LOG_LIMIT = 8 * 1024
MAX_CAPTURE_SAMPLES = 2048
CLIENT_WALL_SECONDS = 20
CLIENT_TARGET = "type=soapy,driver=fluxbench,serial=FLUXBENCH-VIRTUAL-1"

UHD_COMPILE_FUNCTION = ('compile() { /usr/bin/g++ -std=c++17 -O0 -pthread -isystem /usr/include/x86_64-linux-gnu '
            '"$1" -I /flux-runtime/sysroot/usr/include -L "$3" "-Wl,-rpath-link,$3" -luhd -o "$2"; }; ')


def snapshot_source(source, destination):
    fd = os.open(source, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC)
    with os.fdopen(fd, "rb") as f:
        info = os.fstat(f.fileno())
        if not stat.S_ISREG(info.st_mode) or not 1 <= info.st_size <= SOURCE_LIMIT:
            raise Unavailable("Select one regular .cpp source file (1–65536 bytes).")
        data = f.read(SOURCE_LIMIT + 1)
    if not 1 <= len(data) <= SOURCE_LIMIT or b"\0" in data:
        raise Unavailable("Select one text .cpp source file (1–65536 bytes).")
    destination.write_bytes(data)


def snapshot_rx_input(source, destination):
    if source.suffix.lower() != ".sc16":
        raise Unavailable("Select one .sc16 file for virtual RX.")
    limit = 4 * MAX_CAPTURE_SAMPLES
    fd = os.open(source, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC)
    with os.fdopen(fd, "rb") as f:
        info = os.fstat(f.fileno())
        if not stat.S_ISREG(info.st_mode) or not 4 <= info.st_size <= limit or info.st_size % 4:
            raise Unavailable("RX input must be a regular SC16 file with 1–2048 complete I/Q pairs.")
        raw = f.read(limit + 1)
    if len(raw) != info.st_size:
        raise Unavailable("RX input changed size during the snapshot.")
    destination.write_bytes(raw)
    return {"format": "sc16le", "samples": len(raw) // 4, "sampleRate": 1_000_000,
            "sha256": sha256(raw).hexdigest()}


def client_jail(runtime, source, capture=False, rx=None, live_loopback=False, rx_client=None):
    # No host-writable bind mounts. The compiler and client share only bounded
    # disposable tmpfs. The caller's source is copied, not mounted in place.
    argv = ["/usr/bin/unshare", "--user", "--map-root-user", "--net", "--",
            "/usr/bin/bwrap", "--unshare-user", "--disable-userns", "--unshare-pid",
            "--unshare-ipc", "--unshare-uts", "--new-session", "--die-with-parent",
            "--cap-drop", "ALL", "--clearenv", "--symlink", "usr/bin", "/bin",
            "--symlink", "usr/lib", "/lib", "--symlink", "usr/lib64", "/lib64"]
    for path in ("/usr/include", "/usr/lib64", "/usr/lib/gcc", "/usr/libexec/gcc",
                 "/usr/lib/x86_64-linux-gnu", "/usr/bin/sh", "/usr/bin/g++",
                 "/usr/bin/as", "/usr/bin/ld", "/usr/bin/prlimit",
                 "/usr/bin/readlink", "/usr/bin/grep"):
        argv += ["--ro-bind", path, path]
    if capture:
        argv += ["--ro-bind", "/usr/bin/dd", "/usr/bin/dd"]
    if Path("/usr/lib/linux/uapi").exists():
        argv += ["--ro-bind", "/usr/lib/linux/uapi", "/usr/lib/linux/uapi"]
    for path in ("/usr/lib/x86_64-linux-gnu/uhd", "/usr/lib/x86_64-linux-gnu/SoapySDR"):
        if not Path(path).exists():
            continue
        argv += ["--size", "65536", "--tmpfs", path, "--remount-ro", path]
    argv += ["--dev", "/dev", "--proc", "/proc", "--remount-ro", "/proc",
             "--ro-bind", runtime, "/flux-runtime", "--ro-bind", source, "/input/client.cpp",
             "--size", "8388608", "--tmpfs", "/run"]
    if rx_client is not None:
        argv += ["--ro-bind", rx_client, "/input/rx.cpp",
                 "--ro-bind", HERE / "peer_supervisor.cpp", "/input/supervisor.cpp"]
    if live_loopback:
        argv += ["--setenv", "FLUXBENCH_LIVE_LOOPBACK", "1"]
    if rx is not None:
        snapshot, pairs = rx
        argv += ["--ro-bind", snapshot, "/run/rx-wire.sc16",
                 "--setenv", "FLUXBENCH_RX_PAIRS", str(pairs)]
    argv += ["--chdir", "/run", "--setenv", "LC_ALL", "C",
             "--setenv", "PATH", "/usr/bin:/bin", "--setenv", "TMPDIR", "/run",
             "--setenv", "LD_LIBRARY_PATH", f"/flux-runtime/sysroot/{LIB}",
             "--setenv", "UHD_MODULE_PATH", f"/flux-runtime/sysroot/{LIB}/uhd/modules",
             "--setenv", "SOAPY_SDR_PLUGIN_PATH", "/flux-runtime/plugins",
             "--setenv", "UHD_LOG_CONSOLE_LEVEL", "warning",
             "--setenv", "FLUXBENCH_RUN_DIR", "/run", "--setenv", "FLUXBENCH_UHD_ARGS", CLIENT_TARGET,
             "--", "/usr/bin/prlimit", "--fsize=2097152", "--cpu=6", "--as=805306368",
             "--nofile=64", "--core=0", "--"]
    return argv


def bounded_client_command(argv, capture_bytes=0):
    """Time and combined output are enforced outside the isolated process tree."""
    env = {"PATH": "/usr/bin:/bin", "LC_ALL": "C"}
    deadline = time.monotonic() + CLIENT_WALL_SECONDS
    with subprocess.Popen(argv, env=env, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                          stderr=subprocess.PIPE if capture_bytes else subprocess.STDOUT,
                          start_new_session=True) as proc:
        try:
            logs = bytearray()
            raw = bytearray()
            with selectors.DefaultSelector() as selector:
                if capture_bytes:
                    selector.register(proc.stdout, selectors.EVENT_READ, (raw, capture_bytes))
                    selector.register(proc.stderr, selectors.EVENT_READ, (logs, CLIENT_LOG_LIMIT))
                else:
                    selector.register(proc.stdout, selectors.EVENT_READ, (logs, CLIENT_LOG_LIMIT))
                while selector.get_map():
                    remaining = deadline - time.monotonic()
                    events = selector.select(remaining) if remaining > 0 else ()
                    if not events:
                        raise Unavailable("Isolated client exceeded the 20-second wall clock limit.")
                    for key, _ in events:
                        output, limit = key.data
                        block = os.read(key.fd, min(4096, limit + 1 - len(output)))
                        if not block:
                            selector.unregister(key.fileobj)
                            continue
                        output.extend(block)
                        if len(output) > limit:
                            if output is raw:
                                raise Unavailable("Virtual TX capture has more than the expected SC16 pairs.")
                            raise Unavailable("Isolated client exceeded the 8192-byte combined output limit.")
            status = proc.wait(timeout=max(0, deadline - time.monotonic()))
            diagnostic = logs.decode("utf-8", errors="replace").strip()
            if status:
                raise Unavailable(f"Isolated client exited {status}: {diagnostic}")
            if capture_bytes:
                if len(raw) != capture_bytes:
                    raise Unavailable("Virtual TX capture does not have the expected complete SC16 pairs.")
                return diagnostic, bytes(raw)
            return diagnostic
        except subprocess.TimeoutExpired as err:
            raise Unavailable("Isolated client exceeded the 20-second wall clock limit.") from err
        finally:
            # Do not signal a reaped launcher ID; the PID namespace has already
            # been torn down in that case. Kill the group before waiting on abort.
            if proc.returncode is None:
                try:
                    os.killpg(proc.pid, signal.SIGKILL)
                except ProcessLookupError:
                    pass


def execute_source(runtime, source, capture_samples=None, rx_source=None, live_loopback=False,
                   rx_client=None):
    if source.suffix.lower() != ".cpp" or (rx_client is not None and rx_client.suffix.lower() != ".cpp"):
        number = "two explicitly selected .cpp source files" if rx_client is not None else "one explicitly selected .cpp source file"
        raise Unavailable(f"Use {number}.")
    with tempfile.TemporaryDirectory(prefix="fluxbench-uhd-source-") as tmp:
        snapshot = Path(tmp) / "client.cpp"
        snapshot_source(source, snapshot)
        second = None
        if rx_client is not None:
            second = Path(tmp) / "receiver.cpp"
            snapshot_source(rx_client, second)
        rx_info = None
        rx = None
        if rx_source is not None:
            rx_snapshot = Path(tmp) / "rx.sc16"
            rx_info = snapshot_rx_input(rx_source, rx_snapshot)
            rx = (rx_snapshot, rx_info["samples"])
        netns = Path("/proc/self/ns/net").readlink()
        setup = (
            'test ! -e /dev/bus/usb && test ! -e /sys && test ! -e /home && '
            'test ! -e /run/docker.sock && test "$(grep -c : /proc/net/dev)" = 1 && '
            'grep -q "^[[:space:]]*lo:" /proc/net/dev && '
            'test "$(readlink /proc/self/ns/net)" != "$1" || { echo "Isolation check failed"; exit 75; }; '
            'echo "Building against pinned libuhd"; '
            + UHD_COMPILE_FUNCTION)
        if second is not None:
            script = (setup + 'compile /input/client.cpp /run/tx-client "$2"; '
                      'compile /input/rx.cpp /run/rx-client "$2"; '
                      '/usr/bin/g++ -std=c++17 -Wall -Wextra -Werror -O2 /input/supervisor.cpp -o /run/supervisor; '
                      'echo "Running two isolated virtual UHD programs"; exec /run/supervisor')
        else:
            setup += 'compile /input/client.cpp /run/client "$2"; '
            setup += ('echo "Running against the live virtual loopback"; ' if live_loopback
                      else 'echo "Running against the offline virtual USRP"; ')
            script = setup + 'exec /run/client'
        if capture_samples is not None:
            # Only the trusted shell readback uses stdout, not the C++ program or compiler.
            # The fixed leaf is in the isolated tmpfs. O_NOFOLLOW also covers a symlink
            # replacement between the shell check and dd. Never block if replaced by a FIFO.
            script = ('{ ' + setup + '/run/client; '
                      'test -f /run/tx-wire.sc16 && test ! -L /run/tx-wire.sc16 || '
                      '{ echo "No regular virtual TX capture"; exit 76; }; } >&2; '
                      'exec /usr/bin/dd if=/run/tx-wire.sc16 iflag=nofollow,nonblock,count_bytes '
                      'count="$3" status=none')
        capture_bytes = 4 * (capture_samples or 0)
        proof = bounded_client_command([*client_jail(runtime, snapshot, bool(capture_bytes), rx, live_loopback, second),
            "/bin/sh", "-ec", script, "fluxbench-own-uhd-source", netns,
            f"/flux-runtime/sysroot/{LIB}", str(capture_bytes + 1)], capture_bytes)
        return proof, rx_info


def capture_destination(path):
    if path.suffix.lower() != ".sc16":
        raise Unavailable("The new output file must have a .sc16 extension.")
    if path.exists() or path.is_symlink() or not path.parent.is_dir():
        raise Unavailable("Choose a new .sc16 file in an existing directory; no overwrites.")
    return path.parent.resolve() / path.name


def publish_capture(destination, payload):
    """Expose a complete validated file, never replace an existing name."""
    with tempfile.TemporaryDirectory(prefix=".fluxbench-tx-", dir=destination.parent) as tmp:
        staged = Path(tmp) / "capture"
        with staged.open("xb") as file:
            os.fchmod(file.fileno(), 0o600)
            file.write(payload)
            file.flush()
            os.fsync(file.fileno())
        os.link(staged, destination)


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
    parser.add_argument("action", choices=("prepare", "status", "run", "timing-check", "run-source", "run-pair"))
    parser.add_argument("--package-cache", type=Path, help="Local .deb files for offline prepare only.")
    parser.add_argument("--source", type=Path, help="Local trusted .cpp file for run-source only.")
    parser.add_argument("--capture-out", type=Path, help="New .sc16 output file (run-source only).")
    parser.add_argument("--capture-samples", type=int, help="Expected complete I/Q pairs (1–2048).")
    parser.add_argument("--rx-input", type=Path, help="Local SC16 receive input (run-source only).")
    parser.add_argument("--live-loopback", action="store_true", help="In-memory SC16 loopback (run-source only).")
    parser.add_argument("--tx-source", type=Path, help="Local trusted transmitter .cpp (run-pair only).")
    parser.add_argument("--rx-source", type=Path, help="Local trusted receiver .cpp (run-pair only).")
    parser.add_argument("--project", type=Path, help="Local saved Workbench project (run-pair only).")
    parser.add_argument("--tx-id", help="Transmitter id in --project.")
    parser.add_argument("--sample-rate", type=int, choices=(1_000_000, 2_000_000),
                        help="Fixed sample rate for local custom run-pair with --project.")
    parser.add_argument("--rx-window", metavar="START:COUNT",
                        help="Expected zero-based timed RX slice of the graph (with --project).")
    args = parser.parse_args()
    rx_window = None
    if args.rx_window is not None:
        if args.project is None:
            parser.error("--rx-window requires --project")
        fields = args.rx_window.split(":")
        if len(fields) != 2 or not all(1 <= len(field) <= 4 and field.isascii()
                                       and field.isdecimal() for field in fields):
            parser.error("--rx-window must be START:COUNT")
        start, count = map(int, fields)
        if count == 0 or start + count > MAX_CAPTURE_SAMPLES:
            parser.error("--rx-window must select 1–2048 pairs within the graph")
        rx_window = start, count
    if args.action == "run-pair":
        if args.tx_source is None or args.rx_source is None:
            parser.error("run-pair requires --tx-source and --rx-source")
    elif args.tx_source is not None or args.rx_source is not None:
        parser.error("--tx-source and --rx-source are only for run-pair")
    if args.project is not None and args.action != "run-pair":
        parser.error("--project is only for run-pair")
    if (args.tx_id is None) != (args.project is None):
        parser.error("--project and --tx-id must be used together")
    if args.live_loopback and (args.action != "run-source" or args.rx_input is not None or args.capture_out is not None):
        parser.error("--live-loopback requires run-source without file input or output")
    if args.rx_input is not None and args.action != "run-source":
        parser.error("--rx-input is only for run-source")
    capture = args.capture_out is not None
    if capture != (args.capture_samples is not None) or (capture and args.action != "run-source"):
        parser.error("--capture-out and --capture-samples must be used together with run-source")
    if capture and not 1 <= args.capture_samples <= MAX_CAPTURE_SAMPLES:
        parser.error("--capture-samples must be between 1 and 2048")
    if (args.source is not None) != (args.action == "run-source"):
        parser.error("run-source requires --source; other actions do not accept it")
    if args.sample_rate is not None and not (args.action == "run-pair" and args.project is not None):
        parser.error("--sample-rate requires run-pair with --project")
    if args.package_cache is not None and args.action != "prepare":
        parser.error("--package-cache is only for prepare")
    try:
        # Keep the caller-named leaf intact: prepare must not follow a symlink.
        target = args.runtime.expanduser()
        runtime = target.parent.resolve() / target.name
        if args.action == "prepare":
            prepare(runtime, args.package_cache)
        # A stale runtime needs replacement on every host. Report it before
        # checking platform support, still before launching any runtime code.
        verify_manifest(runtime)
        require_platform()
        if args.action == "run-source":
            dest = capture_destination(args.capture_out.expanduser()) if capture else None
            rx_source = args.rx_input.expanduser() if args.rx_input is not None else None
            proof, rx_info = execute_source(runtime, args.source.expanduser(), args.capture_samples, rx_source, args.live_loopback)
            record = {"rxInput": rx_info} if rx_info is not None else {}
            if args.live_loopback:
                record["streamMode"] = "live-loopback"
            if capture:
                proof, raw = proof
                publish_capture(dest, raw)
                record["txCapture"] = {"format": "sc16le", "samples": args.capture_samples,
                                       "sampleRate": 1_000_000, "sha256": sha256(raw).hexdigest()}
            result = {"schemaVersion": 1, "available": True, "backend": "local-uhd-cpp",
                      "virtualOnly": True, "device": "FLUXBENCH-VIRTUAL-1", "output": proof, **record}
        elif args.action == "run-pair":
            clients = (args.tx_source.expanduser(), args.rx_source.expanduser())
            result = {"schemaVersion": 1, "available": True, "backend": "local-uhd-cpp",
                      "virtualOnly": True, "device": "FLUXBENCH-VIRTUAL-1"}
            if args.project is None:
                proof, _ = execute_source(runtime, clients[0], rx_client=clients[1])
                result.update(streamMode="peer-pair", output=proof)
            else:
                from stock_workbench import run_project_pair
                try:
                    capture = run_project_pair(runtime, args.project.expanduser(), args.tx_id, clients, rx_window=rx_window,
                                               sample_rate=args.sample_rate or 1_000_000)
                except RuntimeError as error:
                    raise Unavailable(str(error)) from error
                capture.pop("kind")
                result.update(streamMode="workbench-pair", **capture)
        elif args.action == "run":
            result = execute(runtime, find_node())
        elif args.action == "timing-check":
            with tempfile.TemporaryDirectory(prefix="fluxbench-uhd-time-") as tmp:
                directory = Path(tmp)
                verify_isolation(runtime, directory)
                proof = command([*jail(runtime, directory), "/flux-runtime/timing-check"])
            result = {**metadata(), "available": True, "timingVerified": True, "proof": proof.strip()}
        else:
            find_node()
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
