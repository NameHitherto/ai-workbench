"""Fixed 57 -> 64 electrode map shared by streaming and paired evaluation."""

import numpy as np
from scipy.special import eval_legendre

from .layout import COMMON, POSITIONS, TARGET


def interpolation():
    # Perrin spherical splines, order 4. Fit only observed electrodes.
    xyz = np.array([POSITIONS[c] for c in TARGET], dtype=float)
    xyz /= np.linalg.norm(xyz, axis=1, keepdims=True)
    idx = [TARGET.index(c) for c in COMMON]
    cosine = xyz @ xyz[idx].T
    g = sum(
        (2 * n + 1) * eval_legendre(n, cosine) / (4 * np.pi * (n * (n + 1)) ** 4)
        for n in range(1, 51)
    )
    system = np.ones((58, 58))
    system[:-1, :-1] = g[idx] + np.eye(57) * 1e-5
    system[-1, -1] = 0
    weights = np.c_[g, np.ones(64)] @ np.linalg.inv(system)[:, :57]
    weights[idx] = np.eye(57)
    return weights
