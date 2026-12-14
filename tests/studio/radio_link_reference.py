"""Cross-check known-grant NR data and reference signals using py3gpp 0.6 and NumPy."""
import base64
import hashlib
import json
import subprocess

from radio_reference import np, nr, ROOT


def vectors(direction, bandwidth, mcs, rate, mod, rv, pci, rnti, slot):
    nprb, fft = (25, 512) if bandwidth == 5 else (106, 2048)
    qm = {"QPSK": 2, "16QAM": 4, "64QAM": 6}[mod]
    size = int(nr.nrTBS(mod, 1, nprb, 144, rate / 1024))
    payload = bytes((31*i+7) % 256 for i in range(size//8))
    bits = np.unpackbits(np.frombuffer(payload, dtype=np.uint8)).astype(int)
    info = nr.nrDLSCHInfo(size, rate / 1024)
    packet = nr.nrCRCEncode(bits, info["CRC"])
    blocks = nr.nrCodeBlockSegmentLDPC(packet, info["BGN"])
    encoded = nr.nrLDPCEncode(blocks, info["BGN"])
    coded = nr.nrRateMatchLDPC(encoded, nprb*144*qm, rv, mod, 1)
    if direction == "nr-pdsch":
        data = nr.nrPDSCH([coded], [mod], 1, pci, rnti).ravel()
    else:
        # TS 38.211 §6.3.1.1. CP-OFDM, no UCI, no code-block group
        # retransmissions. py3gpp 0.6 exposes the UL primitives separately.
        mask = nr.nrPRBS(32768*rnti+pci, len(coded))
        data = nr.nrSymbolModulate(np.bitwise_xor(coded, mask), mod)
    nsc = nprb*12
    grid = np.zeros((14, nsc), dtype=complex)
    rs_symbols = [2, 11]
    grid[[i for i in range(14) if i not in rs_symbols], :] = data.reshape(12, nsc)
    if direction == "nr-pdsch":
        carrier = nr.nrCarrierConfig()
        carrier.NSlot, carrier.NCellID, carrier.NSizeGrid = slot, pci, nprb
        cfg = nr.nrPDSCHConfig()
        cfg.PRBSet = np.arange(nprb)
        cfg.NSizeBWP = nprb
        cfg.DMRS.NIDNSCID = pci
        cfg.DMRS.DMRSAdditionalPosition = 1
        rs = nr.nrPDSCHDMRS(cfg, carrier).reshape(2, nsc//2)
        grid[rs_symbols, ::2] = np.sqrt(2)*rs
    else:
        # TS 38.211 §6.4.1.1 type 1, nSCID = 0, port 0.
        for symbol in rs_symbols:
            c_init = ((14*slot+symbol+1)*(2*pci+1)*131072+2*pci) % (1 << 31)
            rs = nr.nrSymbolModulate(nr.nrPRBS(c_init, nsc), "QPSK")
            grid[symbol, ::2] = np.sqrt(2)*rs
    margin = (fft-nsc)//2
    bins = np.pad(grid, ((0, 0), (margin, margin)))
    time = np.fft.ifft(np.fft.ifftshift(bins, axes=1), axis=1)
    slot_iq = np.concatenate([
        np.r_[s[-(fft*(9 + int(i % 7 == 0))//128):], s] for i, s in enumerate(time)
    ]).astype('<c8')
    config = dict(mode=direction, bandwidth=bandwidth, mcs=mcs, rv=rv,
                  pci=pci, rnti=rnti, slot=slot)
    return config, payload, slot_iq, hashlib.sha256(coded.astype('uint8').tobytes()).hexdigest()


def run():
    program = """
      import {readFileSync} from 'node:fs';
      import {nrSharedTx} from './dist/studio/radio-link.mjs';
      import {runFrame} from './dist/studio/radio-core.mjs';
      const {config,payload,iq}=JSON.parse(readFileSync(0,'utf-8'));
      const samples=Float32Array.from(iq);
      const tx=nrSharedTx(config,Buffer.from(payload,'base64'));
      const rx=runFrame(config,{samples});
      console.log(JSON.stringify({tx:Array.from(tx.samples),bytes:Array.from(rx.measurement?.payload||[])}));
    """
    for grant in [
        ("nr-pdsch",5,4,308,"QPSK",0,321,4660,0),
        ("nr-pusch",5,4,308,"QPSK",3,1007,129,9),
        ("nr-pdsch",20,12,434,"16QAM",0,701,2830,2),
        ("nr-pusch",20,20,567,"64QAM",0,41,9999,7),
    ]:
        cfg, payload, iq, digest = vectors(*grant)
        params = dict(config=cfg, payload=base64.b64encode(payload).decode(),
                      iq=iq.view('<f4').tolist())
        result = subprocess.run(['node', '--input-type=module', '-e', program],
                                input=json.dumps(params), text=True, capture_output=True,
                                check=True, cwd=ROOT, timeout=30)
        js = json.loads(result.stdout)
        np.testing.assert_allclose(js['tx'], params['iq'], atol=1e-7, rtol=0)
        assert bytes(js['bytes']) == payload
        print(grant[0], grant[1], 'MHz,', len(payload), 'bytes matched, codeword SHA-256', digest)


if __name__ == "__main__":
    run()
