"""Groups new customers by what they spent, bought and paid, and where they live."""

import pandas as pd

from dipper_data_core.functions.stats import cluster

# K-means treats every value of a text column as its own direction, so rare ones only add noise.
KEPT = 8


def common(values: pd.Series) -> pd.Series:
    known = values.fillna("Not known").astype(str)
    return known.where(known.isin(known.value_counts().index[:KEPT]), "Other")


def run(data: pd.DataFrame, most: int = 6) -> dict[str, object]:
    """Group the customers.

    Args:
        data: One row per customer.
        most: The most groups to look for.
    """
    used = data.assign(product_type=common(data["product_type"]), country=common(data["country"]))
    # A refund can leave less than nothing.
    used["revenue"] = used["revenue"].clip(lower=0)
    columns = ["revenue", "items", "discount_share", "product_type", "country"]
    # A column where everyone is the same says nothing.
    columns = [column for column in columns if used[column].nunique() > 1]
    if not columns:
        everyone = data[["customer_id"]].assign(cluster="Cluster 1")
        same = pd.DataFrame([{"cluster": "Cluster 1", "size": len(data), "share": 1.0}])
        return {"warnings": ["Every customer looks the same."], "groups": same, "rows": everyone}
    logs = {column: "log" for column in ("revenue", "items") if column in columns}
    found = cluster.run(used, columns, encodings=logs, most=most)
    rows = found["rows"]
    # The averages of the real numbers, and the most common text, for a person to read.
    groups = found["clusters"][["cluster", "size", "share"]].copy()
    whole = data.assign(cluster=rows["cluster"].to_numpy())
    for column in ("revenue", "items", "discount_share"):
        means = whole.groupby("cluster")[column].mean().round(3)
        groups[column] = groups["cluster"].map(means)
    for column in ("product_type", "top_product", "country", "region"):
        top = whole.groupby("cluster")[column].agg(
            lambda each: each.dropna().mode().iloc[0] if each.notna().any() else None
        )
        groups[column] = groups["cluster"].map(top)
    return {"warnings": found["warnings"], "groups": groups, "rows": rows[["customer_id", "cluster"]]}
