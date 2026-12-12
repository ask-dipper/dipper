# The Euclidean silhouette contract used by the statistics methods.

from typing import Literal, overload

import numpy as np
from numpy.typing import NDArray

def pairwise_distances(x: NDArray[np.float64], /) -> NDArray[np.float64]: ...
@overload
def silhouette_score(
    x: NDArray[np.float64],
    labels: NDArray[np.int32],
    /,
    *,
    metric: Literal["precomputed"],
) -> float: ...
@overload
def silhouette_score(
    x: NDArray[np.float64],
    labels: NDArray[np.int32],
    /,
    *,
    sample_size: int,
    random_state: int,
) -> float: ...
