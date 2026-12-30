"""Generate deterministic, data-only RF vectors before running the HDL test."""
import argparse
import numpy as np
from fluxbench import World, channels
from fluxbench.hdl_vectors import FixedPoint, export_hdl_vectors


def half_iq(codes):
    # Signed arithmetic right-shift by one: floor for negative odd integers.
    return codes.astype(np.int64)//2


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("directory")
    parser.add_argument("--seed",type=int,default=73)
    args=parser.parse_args()
    rng=np.random.default_rng(args.seed)
    bits=rng.integers(0,2,(1000,2))
    symbols=(1-2*bits[:,0] + 1j*(1-2*bits[:,1]))*.25
    world=World(seed=args.seed,trace_samples=0)
    tx=world.add_radio(name="tx",sample_rate=1e6)
    rx=world.add_radio(name="rx",sample_rate=1e6)
    world.connect(tx,rx,channels.AWGN(30))
    report=export_hdl_vectors(args.directory,world,tx,rx,symbols,half_iq,
                              input_format=FixedPoint(16,15),
                              reference_format=FixedPoint(16,15),
                              reference_id="signed-floor-half-v1")
    print(f"Generated {report['stimulus_shape'][0]} I/Q samples; seed {report['seed']}; HDL comparison not checked")

if __name__=="__main__":
    main()
