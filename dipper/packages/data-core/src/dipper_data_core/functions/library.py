"""The functions a run may use: the ones Dipper ships, and the sources it sent with the run."""

import importlib
import sys
from importlib.abc import InspectLoader
from importlib.machinery import ModuleSpec
from importlib.util import module_from_spec
from typing import TYPE_CHECKING, Protocol, cast, override

from dipper_data_core.functions.support import InputProblemError

if TYPE_CHECKING:
    from collections.abc import Mapping
    from types import CodeType, ModuleType

BUILT_IN = "builtins."


class Run(Protocol):
    """What a function's file defines."""

    def __call__(self, *args: object, **kwargs: object) -> object:
        """Run it."""
        ...


class _Library:
    """The sources that came with this run, and the ones already loaded."""

    def __init__(self) -> None:
        self.sources: dict[str, str] = {}
        self.loaded: dict[str, ModuleType] = {}


_library = _Library()


class _Sent(InspectLoader):
    """Loads a source that came with the run, and shows its lines in a traceback."""

    def __init__(self, source: str) -> None:
        self._source = source

    @override
    def get_source(self, fullname: str) -> str:
        return self._source

    @override
    def get_code(self, fullname: str) -> CodeType:
        return self.source_to_code(self._source, f"{fullname}.py")


def stock(sources: Mapping[str, str]) -> None:
    """Start a run with these sources, by each function's name."""
    _library.sources = dict(sources)
    _library.loaded = {}


def is_sent(filename: str) -> bool:
    """Whether a traceback's file is one of the sources that came with this run."""
    return filename.removesuffix(".py") in _library.sources


def module(name: str) -> ModuleType:
    """The function's file, run once."""
    if name not in _library.loaded:
        found = _built_in(name) if name.startswith(BUILT_IN) else _sent(name)
        if not callable(getattr(found, "run", None)):
            msg = f"{name} has no run function. Define `def run(...)` in it."
            raise InputProblemError(msg)
        _library.loaded[name] = found
    return _library.loaded[name]


def function(name: str) -> Run:
    """A saved function by its name, such as builtins.stats.trend, to call like any other.

    Write the name out in the call. Dipper reads it from the source to send that function along.
    """
    return cast("Run", module(name).run)


def _built_in(name: str) -> ModuleType:
    path = f"dipper_data_core.functions.{name.removeprefix(BUILT_IN)}"
    try:
        return importlib.import_module(path)
    except ModuleNotFoundError as error:
        if error.name is None or not path.startswith(error.name):
            raise
        msg = f"Dipper ships no function named {name}. function.list has the names."
        raise InputProblemError(msg) from error


def _sent(name: str) -> ModuleType:
    source = _library.sources.get(name)
    if source is None:
        msg = (
            f"{name} didn't come with this run. Write its full name out in "
            'dipper.function("..."), since Dipper reads the names from the source.'
        )
        raise InputProblemError(msg)
    loader = _Sent(source)
    made = module_from_spec(ModuleSpec(name, loader, origin=f"{name}.py"))
    # Registered so annotations resolve by module name, as for any imported file.
    sys.modules[name] = made
    loader.exec_module(made)
    return made
