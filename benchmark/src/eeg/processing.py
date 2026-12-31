"""Continuous 2 s windows. Input samples are already deinterleaved, in volts."""

import warnings

import numpy as np
from scipy.signal import butter, resample_poly, sosfilt
from sklearn.decomposition import FastICA
from sklearn.exceptions import ConvergenceWarning

from .layout import AUX, COMMON
from .montage import interpolation


class Pipeline:
    def __init__(self, rate, channels):
        self.rate = rate
        self.order = [channels.index(c) for c in COMMON + AUX]
        self.filter = butter(4, [0.5, 50], btype="bandpass", fs=256, output="sos")
        self.weights = interpolation()
        self.reset()

    def reset(self):
        self.state = np.zeros((len(self.filter), len(self.order), 2))
        self.previous = None

    def push(self, samples):
        # Fixed-size hops keep the rational resampler phase aligned. Retain
        # 2 s of history and 100 ms of lookahead for the polyphase FIR.
        block = samples[self.order]
        if block.shape != (len(self.order), self.rate * 2):
            raise ValueError("采样帧长度错误")
        if not np.isfinite(block).all() or np.max(np.abs(block)) >= 0.374:
            self.reset()
            return None, "invalid_signal"
        if (np.ptp(block[:57], axis=1) < 1e-9).any():
            self.reset()
            return None, "flat_channel"
        previous, self.previous = self.previous, block
        if previous is None:
            return None, "warming_up"
        data = resample_poly(np.hstack((previous, block)), 256, self.rate, axis=1)[:, 486:998]
        data[:57] -= data[:57].mean(axis=0)
        filtered, self.state = sosfilt(self.filter, data, axis=1, zi=self.state)
        return filtered, None

    def restore(self, window, projector, mean):
        x = window[:57]
        cleaned = x - projector @ (x - mean)
        result = self.weights @ cleaned
        return result - result.mean(axis=0)


def fit_ica(windows):
    raw = np.concatenate(windows, axis=1)
    if not np.isfinite(raw).all():
        raise ValueError("校准信号包含非有限值")
    eeg = raw[:57].T
    rank = int(np.linalg.matrix_rank(eeg))
    if rank < 10:
        raise ValueError("校准数据有效秩不足")
    # Remove only the subspace of detected artifacts. Keep residual PCs.
    attempts = []
    for count in (20, 12, 8):
        if count > rank:
            continue
        attempts.append(count)
        ica = FastICA(
            n_components=count, random_state=42, whiten="unit-variance", max_iter=600, tol=0.001
        )
        with warnings.catch_warnings():
            warnings.simplefilter("error", ConvergenceWarning)
            try:
                sources = ica.fit_transform(eeg).T
                break
            except ConvergenceWarning:
                continue
    else:
        raise ValueError("ICA 未收敛，请重新采集校准数据")
    aux = raw[57:]
    refs = np.stack([aux[0] - aux[1], aux[2] - aux[3], aux[4]])
    if (refs.std(axis=1) < 1e-9).any():
        raise ValueError("眼电或心电参考信号缺失")
    corr = np.abs(np.corrcoef(sources, refs)[:-3, -3:])
    if not np.isfinite(corr).all():
        raise ValueError("校准成分相关性无效")
    excluded = np.flatnonzero(corr.max(axis=1) > 0.35)
    if len(excluded) > len(sources) // 2:
        raise ValueError("过多独立成分受到干扰，请重新校准")
    projector = ica.mixing_[:, excluded] @ ica.components_[excluded]
    return (
        projector,
        ica.mean_[:, None],
        {
            "rank": rank,
            "attempts": attempts,
            "iterations": ica.n_iter_,
            "components": len(sources),
            "excluded": excluded.tolist(),
            "correlations": corr.round(4).tolist(),
        },
    )
