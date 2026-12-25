"""The one rule that names a source's raw data, for ingestion and dbt."""


def raw_target_name(source: str) -> str:
    """State folder and local DuckDB file stem for ``source``."""
    return source.replace(".", "_")


def raw_dataset_name(source: str) -> str:
    """Raw warehouse schema for ``source``."""
    return f"raw_{raw_target_name(source)}"
