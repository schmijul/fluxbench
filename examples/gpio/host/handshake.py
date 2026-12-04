#!/usr/bin/env python3
"""Public B200mini/Uno request-acknowledgment reference host."""

import os
import sys

from fluxbench_gpio import JsonLineTransport, ManualGpioDevice, VirtualClock


def main() -> int:
    deadline_us = int(os.environ.get("FLUXBENCH_DEADLINE_US", "2000"))
    poll_us = int(os.environ.get("FLUXBENCH_POLL_US", "50"))
    transport = JsonLineTransport()
    device = ManualGpioDevice(transport)
    clock = VirtualClock(transport)
    request_mask = 1 << 0
    acknowledge_mask = 1 << 1
    device.set_direction(request_mask | acknowledge_mask, request_mask)
    device.write(request_mask, request_mask)
    elapsed = 0
    while elapsed < deadline_us:
        step = min(poll_us, deadline_us - elapsed)
        clock.sleep_us(step)
        elapsed += step
        if device.read(acknowledge_mask) & acknowledge_mask:
            return 0
    print(f"Acknowledgment was not observed within {deadline_us} us.", file=sys.stderr)
    return 3


if __name__ == "__main__":
    raise SystemExit(main())
