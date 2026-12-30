"""Offline part passport. Import through analyze(), never trust a supplied score."""
from .prediction import encode
from .manual import FILE, DIGEST, predict, verify, synthetic
from .bench import MockBench, acquire, set_output
from .analysis import analyze, evaluate
