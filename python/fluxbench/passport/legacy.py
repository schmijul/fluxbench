"""Offline part passport. Import through analyze(), never trust a supplied score."""
from .prediction import FILE, DIGEST, encode, predict, prediction_grid, verify
from .bench import MockBench, acquire, set_output, synthetic
from .analysis import analyze, evaluate
