"""What goes together more often than chance, such as products bought in the same order.

Give one row per basket and item: an order and a product, or a customer and a product type. `lift`
is how many times more often two items share a basket than they would by chance: 1 is chance. Read
it with `together`, since a high lift on a handful of baskets says little.
"""

import numpy as np
import pandas as pd
from scipy import sparse, stats

from dipper_data_core.functions.support import SIGNIFICANCE, InputProblemError, need

RETURNS = {
    "pairs": [
        "item",
        "with_item",
        "together",
        "share_of_item",
        "share_of_with_item",
        "lift",
        "p_value",
    ],
}
MOST_ITEMS = 5_000


def run(
    data: pd.DataFrame, basket: str, item: str, fewest: int = 10, most: int = 50
) -> dict[str, object]:
    """Rank the pairs.

    Args:
        data: One row per basket and item. Repeats count once.
        basket: What items share, such as orders.order_id.
        item: What goes together, such as products.title.
        fewest: Leave out pairs in fewer baskets than this.
        most: How many pairs to return, highest lift first.
    """
    need(data, basket, item)
    rows = data[[basket, item]].dropna().drop_duplicates()
    baskets, basket_names = pd.factorize(rows[basket])
    items, found = pd.factorize(rows[item])
    if len(found) > MOST_ITEMS:
        msg = f"There are {len(found):,} items. Group them, or filter to {MOST_ITEMS:,} or fewer."
        raise InputProblemError(msg)
    names = np.array([str(name) for name in found], dtype=object)
    total = len(basket_names)
    held = sparse.csr_array(
        (np.ones(len(rows), dtype=np.int64), (baskets, items)), shape=(total, len(names))
    )
    shared = sparse.triu(held.T @ held, k=1).tocoo()
    enough = shared.data >= max(fewest, 1)
    first, second, both = shared.row[enough], shared.col[enough], shared.data[enough]
    alone = np.bincount(items, minlength=len(names))
    a, b = alone[first], alone[second]
    p_values = np.asarray(stats.hypergeom.sf(both - 1, total, a, b), dtype=np.float64)
    # Every pair there could be was tried, not only the ones in enough baskets.
    tried = max(1, len(names) * (len(names) - 1) // 2)
    pairs = pd.DataFrame(
        {
            "item": np.take(names, first),
            "with_item": np.take(names, second),
            "together": both,
            "share_of_item": both / a,
            "share_of_with_item": both / b,
            "lift": both * total / (a * b),
            "p_value": np.minimum(1.0, p_values * tried),
        }
    )
    likely = pairs[(pairs["p_value"] < SIGNIFICANCE) & (pairs["lift"] > 1)]
    ranked = likely.sort_values(["lift", "together"], ascending=False).head(most)
    summary = "No pair goes together clearly more often than chance."
    if len(ranked):
        top = ranked.iloc[0]
        summary = (
            f"{len(likely)} pairs go together more than chance. The strongest: {top['item']} and "
            f"{top['with_item']}, {float(top['lift']):.1f} times as often, in "
            f"{int(top['together']):,} of {total:,}."
        )
    return {
        "summary": summary,
        "baskets": total,
        "pairs": ranked.reset_index(drop=True),
    }
