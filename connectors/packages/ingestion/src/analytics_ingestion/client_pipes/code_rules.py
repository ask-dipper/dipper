"""The rules for a pipe's Python resources (ADR 0051).

Where dlt's REST API settings can't describe an API, a resource names a
function in ``pipes/<pipe>.py`` instead of an endpoint:

.. code-block:: yaml

    python: {settings: [client_secret]}
    resources:
      - name: tickets
        python: tickets
        primary_key: id
        incremental: {cursor_path: updated_at, initial_value: "2024-01-01"}

The function is a plain generator, ``def tickets(http, since, until)``, that
yields rows. A resource with ``incremental`` is read by day: ``since`` and
``until`` are the days to read, written as ``initial_value`` is, up to but not
including ``until``. Any other resource gets None for both and yields every
row. The function never imports dlt, opens a file or a socket, or holds a key:
it asks for each request through ``http`` and the toolkit sends it
(``code_run``). ``check_code`` refuses, before anything runs, code that
imports a module outside ``ALLOWED_IMPORTS`` or reaches for Python's
internals. These rules narrow what the code can say; the wall is the child
process it runs in, and the container around that.
"""

import ast
import re
from collections.abc import Sequence
from dataclasses import dataclass
from typing import cast

from analytics_client_config.pipes import NAME

from analytics_ingestion.client_pipes.values import PipeError, mapping

MAX_CODE_BYTES = 100 * 1024
# The modules a pipe's code may import: parsing, dates, math and hashing, with
# no way to a file, a process or a socket. The child hands the code each
# module's public names only, never the modules those import. To allow another
# module, add it here once you have read what its public names can reach:
# typing and dataclasses are left out because they evaluate text as code, and
# functools because update_wrapper reads any attribute by its name.
ALLOWED_IMPORTS = frozenset(
    {
        "base64",
        "collections",
        "csv",
        "datetime",
        "decimal",
        "gzip",
        "hashlib",
        "hmac",
        "io",
        "itertools",
        "json",
        "math",
        "re",
        "time",
        "urllib.parse",
        "uuid",
        "zlib",
    }
)
# Names that reach the interpreter itself, whatever the builtins hold.
FORBIDDEN_NAMES = frozenset(
    {
        "breakpoint",
        "compile",
        "delattr",
        "dir",
        "eval",
        "exec",
        "getattr",
        "globals",
        "help",
        "input",
        "locals",
        "memoryview",
        "open",
        "setattr",
        "type",
        "vars",
    }
)
# Attributes that lead from a generator, frame, traceback or code object to
# the globals of the code that runs the pipe.
INTERNAL_ATTRIBUTE = re.compile(r"_|(gi|cr|ag|f|tb|co)_")
RESOURCE_KEYS = frozenset(
    {"name", "python", "primary_key", "write_disposition", "incremental"}
)
PARAMETERS = ("http", "since", "until")


@dataclass(frozen=True)
class CodeResource:
    """One resource whose rows a function in the pipe's Python file yields."""

    name: str
    function: str


def is_code_resource(item: object) -> bool:
    return isinstance(item, dict) and "python" in item


def code_resource(item: object, where: str) -> CodeResource:
    """Parse one resource that names a Python function."""
    found = mapping(item, where)
    unknown = set(found) - RESOURCE_KEYS
    if unknown:
        raise PipeError(
            f"{where} names a Python function, so it may set only "
            f"{', '.join(sorted(RESOURCE_KEYS))}, not {', '.join(sorted(unknown))}"
        )
    name, function = found.get("name"), found.get("python")
    if not isinstance(name, str) or not NAME.fullmatch(name):
        raise PipeError(
            f"{where} needs a name of lowercase letters, digits and underscores"
        )
    if not isinstance(function, str) or not NAME.fullmatch(function):
        raise PipeError(f"{where}.python must name a function in the pipe's .py file")
    return CodeResource(name, function)


def code_settings(value: object) -> frozenset[str]:
    """The settings the code may name, from the file's top-level ``python``."""
    if value is None:
        return frozenset()
    found = mapping(value, "python")
    if set(found) - {"settings"}:
        raise PipeError("python may set only settings")
    listed = found.get("settings", [])
    names = cast(list[object], listed) if isinstance(listed, list) else [None]
    if not all(isinstance(name, str) and NAME.fullmatch(name) for name in names):
        raise PipeError("python.settings must list setting names")
    return frozenset(cast(list[str], names))


def _imports(node: ast.AST) -> Sequence[str]:
    if isinstance(node, ast.Import):
        return [alias.name for alias in node.names]
    if isinstance(node, ast.ImportFrom):
        return ["." * node.level + (node.module or "")]
    return []


def _import_problem(node: ast.AST) -> str | None:
    for module in _imports(node):
        if module not in ALLOWED_IMPORTS:
            return f"may not import {module or 'a relative module'}"
    if isinstance(node, ast.ImportFrom):
        for alias in node.names:
            if alias.name == "*" or alias.name.startswith("_"):
                return f"may not import {alias.name}"
    return None


def _reach_problem(node: ast.AST) -> str | None:
    """Where the code names or reads something of the interpreter's own."""
    if isinstance(node, ast.Name) and (
        node.id in FORBIDDEN_NAMES or node.id.startswith("__")
    ):
        return f"may not use {node.id}"
    read = [node.attr] if isinstance(node, ast.Attribute) else []
    if isinstance(node, ast.MatchClass):
        read = node.kwd_attrs
    for name in read:
        if INTERNAL_ATTRIBUTE.match(name):
            return f"may not read .{name}"
    return None


def _problem(node: ast.AST) -> str | None:
    return _import_problem(node) or _reach_problem(node)


def check_code(file: str, text: str, functions: Sequence[str]) -> None:
    """Refuse code that breaks the rules, or lacks one of ``functions``."""
    if len(text.encode()) > MAX_CODE_BYTES:
        raise PipeError(f"{file} is larger than {MAX_CODE_BYTES} bytes")
    try:
        tree = ast.parse(text)
    except SyntaxError as error:
        raise PipeError(
            f"{file} is not valid Python: line {error.lineno}: {error.msg}"
        ) from None
    for node in ast.walk(tree):
        problem = _problem(node)
        if problem is not None:
            line = cast(int, getattr(node, "lineno", 0))
            raise PipeError(f"{file} line {line} {problem}")
    defined = {
        node.name
        for node in tree.body
        if isinstance(node, ast.FunctionDef)
        and tuple(arg.arg for arg in node.args.args) == PARAMETERS
    }
    missing = sorted(set(functions) - defined)
    if missing:
        raise PipeError(
            f"{file} must define {', '.join(missing)} as def <name>(http, since, until)"
        )
