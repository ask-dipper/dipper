# The k-means ndarray contract used by the statistics methods.

import numpy as np
from numpy.typing import NDArray

class KMeans:
    def __init__(self, *, n_clusters: int, random_state: int, n_init: int) -> None: ...
    def fit_predict(self, x: NDArray[np.float64], /) -> NDArray[np.int32]: ...
