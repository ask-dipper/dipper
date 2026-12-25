"""Require authored PII decisions, including disabled definitions.

This is a declaration check, not a detector or lineage inference engine.
There are no legacy exceptions: every declared column of a governed model,
seed or snapshot (``governed_projects``: the root project and the toolkit
package) carries a boolean ``config.meta.pii``. So does every column of a
client's own source. The toolkit's raw columns carry none: staging is what
exposes them, and each staging column has its own decision.
"""

from analytics_transformations.layer_dependencies import governed_projects
from analytics_transformations.manifest_values import Problem, mapping, sequence
from analytics_transformations.raw_columns import is_toolkit_source

_GOVERNED_KINDS = ("model", "source", "seed", "snapshot")
RULE = "pii"


def pii_problems(data: object) -> list[Problem]:
    """Every missing or non-boolean PII decision, one per column."""
    manifest = mapping(data)
    projects = governed_projects(data)
    resources = {
        **mapping(manifest.get("nodes", {})),
        **mapping(manifest.get("sources", {})),
    }
    entries = list(resources.items())
    for key, values in mapping(manifest.get("disabled", {})).items():
        entries.extend((key, value) for value in sequence(values))
    found: list[Problem] = []
    for key, value in sorted(entries, key=lambda entry: entry[0]):
        node = mapping(value)
        if node.get("package_name") not in projects or is_toolkit_source(key):
            continue
        if node.get("resource_type") in _GOVERNED_KINDS:
            found.extend(Problem(RULE, key, message) for message in _columns(key, node))
    return found


def _columns(key: str, node: dict[str, object]) -> list[str]:
    """Each declared column without a boolean ``config.meta.pii``, or that the
    resource declares no columns."""
    columns = mapping(node.get("columns", {}))
    if not columns:
        return [f"{key}: declare columns and their PII status"]
    found: list[str] = []
    for name, raw in columns.items():
        column = mapping(raw)
        config = mapping(column.get("config", {}))
        meta = mapping(config.get("meta", {}))
        if type(meta.get("pii")) is not bool:
            found.append(f"{key}.{name}: declare boolean config.meta.pii")
    return found
