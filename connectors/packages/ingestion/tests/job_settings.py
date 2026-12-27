"""A job's run settings, as Dagster's API reports them and the contract records
them."""

from typing import TypedDict, cast

import dagster as dg
from dagster._config import ConfigType, ConfigTypeKind
from dagster._config import Field as DagsterField


class Setting(TypedDict):
    type: str
    required: bool
    description: str | None


class Described(TypedDict):
    description: str | None
    settings: dict[str, dict[str, Setting]]


def type_name(kind: ConfigType) -> str:
    """A setting's type as an API client sends it: String, Int or Bool."""
    inner = kind.type_params
    if kind.kind in (ConfigTypeKind.NONEABLE, ConfigTypeKind.SCALAR_UNION) and inner:
        return type_name(inner[0])
    assert kind.given_name is not None
    return kind.given_name


def settings_of(node: object) -> dict[str, Setting]:
    """The run settings of one op, read from Dagster's untyped config schema."""
    schema = getattr(node, "config_schema", None)
    fields = cast(
        dict[str, DagsterField],
        getattr(getattr(schema, "config_type", None), "fields", None) or {},
    )
    return {
        name: {
            "type": type_name(declared.config_type),
            "required": bool(declared.is_required),
            "description": declared.description,
        }
        for name, declared in fields.items()
    }


def describe(loaded: dg.Definitions, name: str) -> Described:
    """A job's description and run settings, as Dagster's API reports them."""
    job = loaded.resolve_job_def(name)
    settings = {node.name: settings_of(node) for node in job.all_node_defs}
    return {
        "description": job.description,
        "settings": {op: found for op, found in settings.items() if found},
    }


def typed(settings: dict[str, dict[str, Setting]]) -> dict[str, object]:
    """Each op's settings as the contract records them: type and whether
    required. Descriptions are read from Dagster."""
    return {
        op: {
            field: {"type": found["type"], "required": found["required"]}
            for field, found in fields.items()
        }
        for op, fields in settings.items()
    }
