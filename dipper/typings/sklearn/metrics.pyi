# The Euclidean silhouette contract used by the cluster function.

import numpy as np
from numpy.typing import NDArray

def silhouette_score(x: NDArray[np.float64], labels: NDArray[np.int32], /) -> float: ...
