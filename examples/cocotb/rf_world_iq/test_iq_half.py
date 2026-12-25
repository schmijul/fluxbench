"""Trusted local RTL example; run only after installing cocotb and a simulator."""
import hashlib
import json
import os
from pathlib import Path
import random

import cocotb
from cocotb.triggers import Timer
import numpy as np


def signed16(value):
    raw=int(value)&0xffff
    return raw-65536 if raw&0x8000 else raw


@cocotb.test()
async def compare_iq_with_backpressure(dut):
    root=Path(os.environ["VECTOR_DIR"])
    manifest=json.loads((root/"manifest.json").read_text())
    assert manifest["input_format"]["bits"]==16 and manifest["reference_format"]["bits"]==16
    assert manifest["reference_id"]=="signed-floor-half-v1"
    for filename in ("stimulus.npy","reference.npy"):
        assert hashlib.sha256((root/filename).read_bytes()).hexdigest()==manifest["sha256"][filename]
    stimulus=np.load(root/"stimulus.npy",allow_pickle=False)
    expected=np.load(root/"reference.npy",allow_pickle=False)
    assert stimulus.shape==expected.shape and stimulus.shape[0]>0
    rng=random.Random(manifest["seed"])
    dut.clk.value=0
    dut.rst.value=1
    dut.s_valid.value=0
    dut.s_i.value=0
    dut.s_q.value=0
    dut.m_ready.value=0
    for _ in range(2):
        await Timer(5,unit="ns")
        dut.clk.value=1
        await Timer(5,unit="ns")
        dut.clk.value=0
    dut.rst.value=0
    sent=received=0
    stalled=None
    for cycle in range(20*len(stimulus)+100):
        dut.s_valid.value=int(sent<len(stimulus))
        if sent<len(stimulus):
            dut.s_i.value=int(stimulus[sent,0])&0xffff
            dut.s_q.value=int(stimulus[sent,1])&0xffff
        dut.m_ready.value=int(rng.random()>=.35)
        await Timer(5,unit="ns")
        valid=bool(int(dut.m_valid.value))
        ready=bool(int(dut.m_ready.value))
        actual=(signed16(dut.m_i.value),signed16(dut.m_q.value))
        if stalled is not None:
            assert valid and actual==stalled, f"unstable while stalled at cycle {cycle}, seed {manifest['seed']}"
        stalled=actual if valid and not ready else None
        accept=sent<len(stimulus) and bool(int(dut.s_ready.value))
        if valid and ready:
            assert received<len(expected), f"extra output cycle {cycle}"
            wanted=tuple(map(int,expected[received]))
            assert actual==wanted, f"sample {received}, cycle {cycle}, seed {manifest['seed']}: expected {wanted}, got {actual}"
            received+=1
        dut.clk.value=1
        await Timer(5,unit="ns")
        dut.clk.value=0
        sent+=int(accept)
        if sent==received==len(stimulus):
            break
    assert sent==received==len(stimulus), f"timeout: {sent} sent, {received} received, seed {manifest['seed']}"
    dut.s_valid.value=0
    dut.m_ready.value=1
    for _ in range(3):
        await Timer(5,unit="ns")
        assert not bool(int(dut.m_valid.value)), "unexpected extra output"
        dut.clk.value=1
        await Timer(5,unit="ns")
        dut.clk.value=0
    dut._log.info("Compared %d samples with seed %d",received,manifest["seed"])
