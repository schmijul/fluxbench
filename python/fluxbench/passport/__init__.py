"""Offline part passport. Import through analyze(), never trust a supplied score."""
from .prediction import FILE, DIGEST, encode, predict, verify
from .bench import MockBench, acquire, set_output, synthetic
from .analysis import analyze, evaluate
