"""Average ranks and two-sided tests for Dipper's finite numeric samples."""

import ctypes
from math import isfinite, sqrt
from typing import TYPE_CHECKING

import numpy as np
import scipy

from dipper_data_core.statistics.common import normal_p_value
from dipper_data_core.statistics.native import LIBRARY

if TYPE_CHECKING:
    from dipper_data_core.statistics.common import Vector

# With eight or fewer values on either side, SciPy can use an exact test.
EXACT_LIMIT = 8


def ranked(values: Vector) -> tuple[Vector, float]:
    """Return one-based midranks in input order and the tie correction sum(t³ - t)."""
    if LIBRARY is None:
        _, inverse, counts = np.unique(values, return_inverse=True, return_counts=True)
        middle = counts.cumsum() - (counts - 1) / 2
        return middle[inverse], float((counts**3 - counts).sum())
    ranks = np.array(values, dtype=np.float64, order="C", copy=True)
    data = (ctypes.c_double * ranks.size).from_buffer(ranks)
    native = LIBRARY.dipper_rank
    native.argtypes = [ctypes.POINTER(ctypes.c_double), ctypes.c_size_t]
    native.restype = ctypes.c_double
    ties = float(native(data, len(data)))
    if not isfinite(ties):
        msg = "Ranks need between 1 and 200,000 finite numbers."
        raise ValueError(msg)
    return ranks, ties


def u_p_value(u: float, sizes: tuple[int, int], ties: float) -> float:
    """Tie-corrected normal approximation, moving U half a step toward its mean."""
    left, right = sizes
    n, pairs = left + right, left * right
    deviation = sqrt(pairs / 12 * ((n + 1) - ties / (n * (n - 1))))
    if deviation == 0:
        # A constant column has no finite test result.
        msg = "A comparison needs more than one distinct value."
        raise ValueError(msg)
    return normal_p_value(max(0.0, abs(u - pairs / 2) - 0.5) / deviation)


def mann_whitney(left: Vector, right: Vector) -> tuple[float, float]:
    """Return the first sample's U statistic and the two-sided p-value."""
    sizes = len(left), len(right)
    both = np.concatenate((left, right))
    if np.ptp(both) == 0:
        # Every pair is a tie, which SciPy gives no p-value.
        return sizes[0] * sizes[1] / 2, 1.0
    if min(sizes) <= EXACT_LIMIT:
        test = scipy.stats.mannwhitneyu(left, right)
        return float(test.statistic), float(test.pvalue)
    ranks, ties = ranked(both)
    u = float(ranks[: len(left)].sum()) - len(left) * (len(left) + 1) / 2
    return u, u_p_value(u, sizes, ties)


def spearman(left: Vector, right: Vector) -> tuple[float, float]:
    """Correlate paired midranks and use SciPy's two-sided Student t tail."""
    x, _ = ranked(left)
    y, _ = ranked(right)
    rho = float(np.corrcoef(x, y)[1, 0])
    if abs(rho) == 1:
        return rho, 0.0
    degrees = len(left) - 2
    t = abs(rho) * sqrt(degrees / ((rho + 1) * (1 - rho)))
    return rho, float(2 * scipy.special.stdtr(degrees, -t))
