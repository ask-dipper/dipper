"""Read a warehouse adapter's settings from the environment. An error names
the variable and never its value."""

import re
from collections.abc import Mapping
from pathlib import Path

IDENTIFIER = re.compile(r"[A-Za-z_][A-Za-z0-9_]*")


def required(env: Mapping[str, str], name: str) -> str:
    value = env.get(name, "").strip()
    if not value:
        raise ValueError(f"Set {name}")
    return value


def identifier(env: Mapping[str, str], name: str) -> str:
    value = required(env, name)
    if not IDENTIFIER.fullmatch(value):
        raise ValueError(f"{name} must be an identifier")
    return value


def file_path(env: Mapping[str, str], name: str) -> Path:
    path = Path(required(env, name))
    if not path.is_absolute():
        raise ValueError(f"{name} must be an absolute path")
    return path
