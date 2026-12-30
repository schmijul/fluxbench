"""Run from your reviewed CI program; the manifest never loads Python code."""
import json
from pathlib import Path
import numpy as np
from fluxbench.modem_verification import verify_modem_suite, write_modem_report, exit_code


def transmit(bits):
    # Replace these two top-level, stateless functions with your own modem.
    return (0.5 - bits).astype(np.complex128)


def receive(iq):
    return iq.real < 0


if __name__ == "__main__":
    suite = json.loads(Path(__file__).with_name("bpsk-modem-suite.json").read_text())
    # Generic modems do not assume independent bits: use more independent
    # packets, or choose PER. This is a conservative BER gate.
    suite["cases"][0].update(trials=8000, minTrials=8000, packetBits=256)
    result = verify_modem_suite(suite, transmitter=transmit, receiver=receive)
    write_modem_report(result, "modem-evidence")
    raise SystemExit(exit_code(result))
