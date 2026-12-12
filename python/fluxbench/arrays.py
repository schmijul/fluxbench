"""Optional NumPy experiments using the Studio OFDM transmitter and detector."""
from __future__ import annotations

import math

from .studio import _config, run_ofdm


def steering_vector(angle_deg, *, elements=8, spacing=0.5):
    """Unit-norm broadside-referenced uniform linear array, spacing in wavelengths."""
    import numpy as np
    if not isinstance(elements, int) or not 1 <= elements <= 1024 or not 0 < spacing <= 100:
        raise ValueError("Expected 1–1024 elements and positive spacing up to 100 wavelengths")
    theta = np.asarray(angle_deg,dtype=float)
    if not np.all(np.abs(theta) <= 90):
        raise ValueError("Angle must be within ±90 degrees of broadside")
    delays = spacing*np.sin(np.deg2rad(theta))[...,None]*np.arange(elements)
    return np.exp(2j*np.pi*delays)/math.sqrt(elements)


def beamform(samples, angle_deg, *, spacing=0.5):
    """Delay-and-sum over the first dimension of a synchronized narrowband array."""
    import numpy as np
    arr = np.asarray(samples,dtype=complex)
    if arr.ndim != 2 or not np.isfinite(arr).all() or not arr.size:
        raise ValueError("Expected a finite elements × samples matrix")
    return steering_vector(angle_deg, elements=arr.shape[0], spacing=spacing).conj() @ arr


def run_mimo(settings, matrix, *, snr=30.0, noise_seed=1, equalizer="mmse",
             traces=False, repo_root=None, node="node", timeout=60):
    """Frequency-selective spatial multiplexing with known CSI and synchronous sampling.

    Matrix shape is (receivers, transmitters[, taps]), first tap at zero delay.
    Reuses Studio for the independent data streams and bit decisions. Noise
    power is referenced to one TX's nominal per-active-bin power at unit gain.
    """
    import numpy as np
    h = np.asarray(matrix,dtype=complex)
    if h.ndim == 2:
        h = h[...,None]
    if h.ndim != 3 or not 1 <= h.shape[1] <= h.shape[0] <= 16 or not np.isfinite(h).all():
        raise ValueError("Expected finite channel taps for 1 ≤ TX ≤ RX ≤ 16")
    if equalizer not in ("zf","mmse") or not -30 <= snr <= 180:
        raise ValueError("Use zf or mmse with SNR between −30 and 180 dB")
    nr,nt,depth = h.shape
    cfg = _config(settings)
    supported = {"fft","cp","modulation","symbols","sampleRate","seed","pilotSpacing","guard","code"}
    extra = set(cfg)-supported
    if extra:
        raise ValueError("Specify waveform settings only. Remove "+", ".join(sorted(extra)))
    cfg.update(channel="ideal", estimator="none", equalizer="none", correctCfo=False)
    opts = dict(repo_root=repo_root, node=node, timeout=timeout)
    first = run_ofdm(cfg, traces=True, **opts)
    n,cp = first["config"]["fft"],first["config"]["cp"]
    if not 1 <= depth <= cp+1:
        raise ValueError("Channel memory must fit the cyclic prefix")
    if len(first["tx"])*nr > 2_000_000:
        raise ValueError("Reduce symbols to at most 2 million combined RX samples")
    seeds = [1+(first["config"]["seed"]-1+104729*i) % (2**32-1) for i in range(nt)]
    tx = np.empty((nt,len(first["tx"])), dtype=complex)
    tx[0] = first["tx"]
    for i in range(1,nt):
        tx[i] = run_ofdm(dict(cfg,seed=seeds[i]),traces=True,**opts)["tx"]
    # Independent Gaussian receiver noise. Columns in h are not renormalized.
    active = len(first["pilots"])+len(first["carriers"])
    variance = 10**(-snr/10)
    std = 0.25*math.sqrt(n/active*variance/2)
    rng = np.random.default_rng(noise_seed)
    shape = (nr,tx.shape[1])
    y = (rng.normal(size=shape)+1j*rng.normal(size=shape))*std
    for i in range(nr):
        for j in range(nt):
            y[i] += np.convolve(tx[j],h[i,j])[:tx.shape[1]]
    # Per-bin channel, indexed as (frequency, receiver, transmitter).
    H = np.fft.fft(h,n=n,axis=-1).transpose(2,0,1)
    sv = np.linalg.svd(H,compute_uv=False)
    if equalizer == "zf":
        occupied = np.array([*first["carriers"],*first["pilots"]])
        if np.any(sv[occupied,-1] <= sv[occupied,0]*1e-12):
            raise ValueError("Rank-deficient occupied bin. Use MMSE or a different channel.")
        W = np.linalg.pinv(H,rcond=1e-12)
    else:
        u,d,vh = np.linalg.svd(H,full_matrices=False)
        W = (vh.conj().transpose(0,2,1)*(d/(d*d+variance))[:,None,:]) @ u.conj().transpose(0,2,1)
    Y = np.fft.fft(y.reshape(nr,-1,n+cp)[:,:,cp:],axis=-1)
    recovered = np.fft.ifft(np.einsum("ftr,rsf->tsf",W,Y),axis=-1)
    if cp:
        recovered = np.concatenate((recovered[:,:,-cp:],recovered),axis=-1)
    recovered = recovered.reshape(nt,-1)
    streams = []
    for i in range(nt):
        run = run_ofdm(dict(cfg,seed=seeds[i]),capture=recovered[i],**opts)
        streams.append(dict(seed=seeds[i],metrics=run["metrics"]))
    errors = sum(s["metrics"]["errors"] for s in streams)
    bits = sum(s["metrics"]["bits"] for s in streams)
    result = dict(schemaVersion=1, bits=bits, errors=errors, ber=errors/bits, streams=streams,
                  equalizer=equalizer, txCount=nt, rxCount=nr, snr=snr, noiseSeed=noise_seed)
    if traces:
        result.update(tx=tx,rx=y,estimated=recovered,weights=W)
    return result


def _basis(values, order, depth):
    import numpy as np
    if (not isinstance(order,int) or order % 2 != 1 or not 1 <= order <= 11
            or not isinstance(depth,int) or not 1 <= depth <= 16):
        raise ValueError("Use odd order 1–11 and depth 1–16")
    x = np.asarray(values,dtype=complex)
    width = depth*((order+1)//2)
    if x.ndim != 1 or len(x) < depth or len(x)*width > 8_000_000 or not np.isfinite(x).all():
        raise ValueError("Use a finite vector with at least depth samples and up to 8 million basis entries")
    design = np.zeros((len(x),width),dtype=complex)
    # Columns ordered by lag, then ascending odd degree. Assume zero initial state.
    with np.errstate(over="raise",invalid="raise"):
        for lag in range(depth):
            v = x[:len(x)-lag]
            for k,degree in enumerate(range(1,order+1,2)):
                design[lag:,lag*((order+1)//2)+k] = v*np.abs(v)**(degree-1)
    return design


def fit_predistorter(drive, measured, *, order=5, depth=1):
    """Indirect learning from prealigned, gain-normalized baseband input/output pairs."""
    import numpy as np
    x = np.asarray(drive,dtype=complex)
    design = _basis(measured,order,depth)
    if x.shape != (len(design),) or not np.isfinite(x).all():
        raise ValueError("Expected matched input and output vectors")
    coeff, _, rank, _ = np.linalg.lstsq(design[depth-1:],x[depth-1:],rcond=None)
    if rank != design.shape[1]:
        raise ValueError("Rank-deficient training data. Vary sample levels or reduce model order.")
    return coeff.reshape(depth,-1)


def predistort(samples, coefficients):
    """Apply a fitted memory polynomial without limiting its output."""
    import numpy as np
    a = np.asarray(coefficients,dtype=complex)
    if a.ndim != 2 or not np.isfinite(a).all():
        raise ValueError("Expected a finite coefficient matrix")
    return _basis(samples,2*a.shape[1]-1,a.shape[0]) @ a.ravel()
