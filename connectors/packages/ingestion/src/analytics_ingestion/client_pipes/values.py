"""What every rule for a pipe's file shares: its error, and reading a mapping."""

from collections.abc import Mapping
from typing import cast


class PipeError(ValueError):
    """The pipe file breaks a rule; the message names the rule and the place,
    never a value from the settings file."""


def mapping(value: object, where: str) -> Mapping[str, object]:
    """``value`` as a mapping with text keys, or a ``PipeError`` naming
    ``where``."""
    if not isinstance(value, dict):
        raise PipeError(f"{where} must be a mapping")
    found = cast(dict[object, object], value)
    if not all(isinstance(key, str) for key in found):
        raise PipeError(f"{where} must be a mapping")
    return cast(Mapping[str, object], found)
