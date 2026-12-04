# The Euclidean silhouette contract used by the statistics methods.

import numpy as np
from numpy.typing import NDArray

def silhouette_score(
    x: NDArray[np.float64],
    labels: NDArray[np.int32],
    /,
    *,
    sample_size: int,
    random_state: int,
) -> float: ...
