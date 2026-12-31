"""Typed readers of parsed JSON, shared by the memory measurement's scripts."""

import json
from typing import cast

Json = dict[str, object]


def parse(text: str | bytes) -> Json:
    return fields(cast(object, json.loads(text)))


def fields(value: object) -> Json:
    if not isinstance(value, dict):
        raise TypeError("expected a JSON object")
    return cast(Json, value)


def items(value: object) -> list[Json]:
    if not isinstance(value, list):
        raise TypeError("expected a JSON list")
    return [fields(item) for item in cast(list[object], value)]


def number(value: object) -> float:
    return float(value) if isinstance(value, int | float) else 0.0
