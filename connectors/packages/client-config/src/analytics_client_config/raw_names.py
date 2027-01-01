"""The one rule that names a source's raw data, for ingestion and dbt."""

# Owns ``raw_functions``, the tables of results worked out outside the warehouse
# (ADR 0122). No source or pipe may take the name.
RESULTS_SOURCE = "functions"


def raw_target_name(source: str) -> str:
    """State folder and local DuckDB file stem for ``source``."""
    return source.replace(".", "_")


def raw_dataset_name(source: str) -> str:
    """Raw warehouse schema for ``source``."""
    return f"raw_{raw_target_name(source)}"
