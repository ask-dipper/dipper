# MSTL's ndarray input/output contract (statsmodels 0.15).

import numpy as np
from numpy.typing import NDArray

class DecomposeResult:
    resid: NDArray[np.float64]

class MSTL:
    def __init__(
        self,
        endog: NDArray[np.float64],
        *,
        periods: list[int],
        stl_kwargs: dict[str, bool],
    ) -> None: ...
    def fit(self) -> DecomposeResult: ...
