"""Run three cold starts on the configured software-only 5G SA runtime."""

from .jobs import run_job


def run_5g_session(*, url="http://127.0.0.1:4174", timeout=1500, on_progress=None):
    """Run the two-device n78 experiment. This never falls back to a synthetic trace."""
    return run_job("5g-sa", {"scenario": "n78-two-ue"}, url=url,
                   timeout=timeout, on_progress=on_progress)
