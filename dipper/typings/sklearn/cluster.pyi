# Types for Dipper's narrow scikit-learn API; upstream ships no type declarations.
# The k-means ndarray contract used by the cluster function.

import numpy as np
from numpy.typing import NDArray

class KMeans:
    inertia_: float
    def __init__(self, *, n_clusters: int, random_state: int, n_init: int) -> None: ...
    def fit_predict(self, x: NDArray[np.float64], /) -> NDArray[np.int32]: ...
