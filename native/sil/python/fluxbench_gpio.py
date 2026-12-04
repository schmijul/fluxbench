"""Thin manual-GPIO and clock bindings for the Fluxbench JSON Lines service.

The UHD class is opt-in: importing this module never imports or opens UHD.
"""

from __future__ import annotations

import json
import sys
import time
from dataclasses import dataclass
from typing import IO, Any


class GpioProtocolError(RuntimeError):
    """The SIL service rejected a GPIO operation."""

    def __init__(self, code: str, message: str):
        super().__init__(f"{code}: {message}")
        self.code = code


class JsonLineTransport:
    def __init__(self, reader: IO[str] = sys.stdin, writer: IO[str] = sys.stdout):
        self.reader = reader
        self.writer = writer
        self._request_id = 0

    def request(self, operation: str, **fields: Any) -> dict[str, Any]:
        self._request_id += 1
        request = {"id": self._request_id, "op": operation, **fields}
        self.writer.write(json.dumps(request, separators=(",", ":")) + "\n")
        self.writer.flush()
        response_text = self.reader.readline()
        if not response_text:
            raise GpioProtocolError("TRANSPORT_CLOSED", "GPIO service closed the JSON Lines stream")
        try:
            response = json.loads(response_text)
        except json.JSONDecodeError as error:
            raise GpioProtocolError("INVALID_RESPONSE", str(error)) from error
        if response.get("id") != self._request_id:
            raise GpioProtocolError("RESPONSE_MISMATCH", "response id does not match request")
        if not response.get("ok"):
            detail = response.get("error") or {}
            raise GpioProtocolError(detail.get("code", "GPIO_ERROR"), detail.get("message", "operation failed"))
        return response


@dataclass
class ManualGpioDevice:
    transport: JsonLineTransport
    bank: str = "FP0"

    def set_direction(self, mask: int, output_bits: int) -> int:
        return int(self.transport.request("set_direction", bank=self.bank, mask=mask, value=output_bits)["value"])

    def write(self, mask: int, value: int) -> int:
        return int(self.transport.request("write", bank=self.bank, mask=mask, value=value)["value"])

    def read(self, mask: int) -> int:
        return int(self.transport.request("read", bank=self.bank, mask=mask)["value"])


@dataclass
class VirtualClock:
    transport: JsonLineTransport

    def sleep_us(self, duration: int) -> int:
        return int(self.transport.request("sleep_us", duration=duration)["cycles"])


class UhdManualGpioDevice:
    """Opt-in adapter around an already opened ``uhd.usrp.MultiUSRP`` handle."""

    def __init__(self, multi_usrp: Any, bank: str = "FP0"):
        self.device = multi_usrp
        self.bank = bank

    def set_direction(self, mask: int, output_bits: int) -> int:
        self.device.set_gpio_attr(self.bank, "CTRL", 0, mask)
        self.device.set_gpio_attr(self.bank, "DDR", output_bits, mask)
        return int(self.device.get_gpio_attr(self.bank, "DDR"))

    def write(self, mask: int, value: int) -> int:
        self.device.set_gpio_attr(self.bank, "OUT", value, mask)
        return int(self.device.get_gpio_attr(self.bank, "OUT"))

    def read(self, mask: int) -> int:
        return int(self.device.get_gpio_attr(self.bank, "READBACK")) & mask


class MonotonicClock:
    """Real clock used only by an explicitly selected physical UHD host."""

    @staticmethod
    def sleep_us(duration: int) -> int:
        time.sleep(duration / 1_000_000)
        return time.monotonic_ns()
