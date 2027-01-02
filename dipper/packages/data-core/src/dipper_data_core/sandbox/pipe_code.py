"""Trying a pipe's Python resource offline, inside a code run (concept/connectors.md#the-draft).

A custom pipe may hold a small Python file where dlt's REST API settings fall short: one function
per resource, `def <name>(http, since, until)`, that yields rows. Dipper Connectors runs it in
a separate process, where `http` sends requests to the pipe's hosts. Here the same function
runs against pages saved from the API's docs or an earlier check. Nothing leaves the run:
`http` answers each request with the next saved page that matches it.

The rules are Dipper Connectors' own (its ADR 0051), so code that passes here passes there: only the
modules its contract lists may be imported, and code that reaches for Python's internals is
refused before it runs.
"""

import ast
import builtins
import importlib
import json
import re
import runpy
import tempfile
import types
from collections.abc import Callable, Iterable, Iterator, Mapping, Sequence
from pathlib import Path
from typing import cast

from pydantic import BaseModel, ConfigDict, Field, JsonValue

FILE = "pipe.py"
# What Dipper Connectors gives each function.
PARAMETERS = ("http", "since", "until")
# A trial reads at most as many rows per resource as Dipper Connectors checks.
MAX_ROWS = 1000
SAMPLE_ROWS = 5
# The first status that isn't a success.
BAD_STATUS = 400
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
# Attributes that lead from a generator, frame, or traceback to the code that runs the pipe.
INTERNAL_ATTRIBUTE = re.compile(r"_|(gi|cr|ag|f|tb|co)_")
# Modules whose public names include ways to open a file: only these names pass.
ONLY: Mapping[str, Sequence[str]] = {
    "io": ("StringIO", "BytesIO"),
    "gzip": ("compress", "decompress", "BadGzipFile"),
}
BUILTINS = (
    "abs all any bin bool bytearray bytes callable chr classmethod complex dict divmod enumerate "
    "filter float format frozenset hasattr hash hex id int isinstance issubclass iter len list "
    "map max min next object oct ord pow property range repr reversed round set slice sorted "
    "staticmethod str sum super tuple zip True False None NotImplemented Ellipsis "
    "__build_class__ ArithmeticError AssertionError AttributeError BaseException Exception "
    "GeneratorExit IndexError KeyError LookupError NotImplementedError OverflowError "
    "RuntimeError StopIteration TypeError UnicodeDecodeError UnicodeError ValueError "
    "ZeroDivisionError"
)


class PipeCodeError(Exception):
    """The code breaks one of Dipper Connectors' rules, or didn't yield rows."""


class HttpError(Exception):
    """A request no saved page answers, or one Dipper Connectors would refuse."""


class Page(BaseModel):
    """One saved answer: the request it answers, and what the API said."""

    model_config = ConfigDict(extra="forbid", frozen=True)

    method: str = "GET"
    path: str
    params: dict[str, JsonValue] | None = None
    status: int = 200
    headers: dict[str, str] = Field(default_factory=dict)
    body: JsonValue = Field(default=None, alias="json")
    text: str | None = None


class Trial(BaseModel):
    """What to try: the code, the function, and the pages its requests are answered from."""

    model_config = ConfigDict(extra="forbid", frozen=True)

    code: str
    function: str
    pages: list[Page]
    since: JsonValue = None
    until: JsonValue = None
    settings: list[str] = Field(default_factory=list)
    imports: list[str]
    base_url: str = ""
    # Where a POST only reads. None for a Dipper Connectors from before pipes only read.
    reads: list[str] | None = None


class Response:
    """What the API answered, as Dipper Connectors hands it to the code."""

    def __init__(self, page: Page) -> None:
        """Hold the saved page's status, headers, and body."""
        self.status = page.status
        self.headers = dict(page.headers)
        self.text = page.text if page.text is not None else json.dumps(page.body)

    @property
    def ok(self) -> bool:
        """Whether the status is below 400."""
        return self.status < BAD_STATUS

    @property
    def content(self) -> bytes:
        """The body as bytes."""
        return self.text.encode()

    def json(self) -> JsonValue:
        """The body parsed as JSON."""
        return cast("JsonValue", json.loads(self.text))


def _same(asked: object, saved: Mapping[str, JsonValue] | None) -> bool:
    """Whether a request's parameters are the saved page's. A page that names none takes any."""
    if saved is None:
        return True
    found: Mapping[str, object] = (
        cast("Mapping[str, object]", asked) if isinstance(asked, dict) else {}
    )
    return {key: str(value) for key, value in found.items() if value is not None} == {
        key: str(value) for key, value in saved.items() if value is not None
    }


class Http:
    """The `http` a resource's function gets, answering from saved pages."""

    def __init__(self, trial: Trial) -> None:
        """Start with every saved page unused."""
        self._pages = list(trial.pages)
        self._settings = frozenset(trial.settings)
        self._base = trial.base_url
        self._reads = (
            None if trial.reads is None else frozenset(self._address(path) for path in trial.reads)
        )
        self.asked: list[dict[str, JsonValue]] = []

    def get(self, path: str, **options: object) -> Response:
        """GET a path under the pipe's base address. Options: params, headers, binary."""
        return self.request("GET", path, **options)

    def post(self, path: str, **options: object) -> Response:
        """POST to a path. Options: params, headers, json or data, binary."""
        return self.request("POST", path, **options)

    def request(self, method: str, path: str, **options: object) -> Response:
        """Answer a request with the first unused saved page for its method, path, and params."""
        unknown = set(options) - {"params", "headers", "json", "data", "binary"}
        if unknown:
            msg = f"http.request takes no {', '.join(sorted(unknown))}"
            raise TypeError(msg)
        self._only_reads(method.upper(), path)
        self._named(options)
        params = options.get("params")
        said = json.dumps(params, default=str) if params else ""
        self.asked.append({"method": method.upper(), "path": path, "params": said})
        for at, page in enumerate(self._pages):
            if (
                page.method.upper() == method.upper()
                and page.path.strip("/") == path.strip("/")
                and _same(params, page.params)
            ):
                del self._pages[at]
                return Response(page)
        msg = f"No saved page answers {method.upper()} {path} {said}".rstrip()
        raise HttpError(msg)

    def setting(self, name: str) -> dict[str, str]:
        """A value from the pipe's key form, by name. Dipper Connectors fills it in as it sends."""
        return {"setting": name}

    def _address(self, path: str) -> str:
        """The whole address a path names, without its query or the slash at its end."""
        whole = path if "://" in path else f"{self._base.rstrip('/')}/{path.lstrip('/')}"
        return re.split(r"[?#]", whole, maxsplit=1)[0].rstrip("/")

    def _only_reads(self, method: str, path: str) -> None:
        """Refuse what could change something in the tool, as Dipper Connectors does."""
        if self._reads is None or method == "GET":
            return
        if method != "POST":
            msg = f"A pipe only reads, so it can't send {method}"
            raise HttpError(msg)
        if self._address(path) not in self._reads:
            msg = (
                f"A pipe only reads, so it can't POST to {path}. If a POST there changes nothing, "
                "list its path in the pipe's reads"
            )
            raise HttpError(msg)

    def _named(self, value: object) -> None:
        """Refuse a setting the draft's python.settings doesn't list, as Dipper Connectors does."""
        if isinstance(value, dict):
            found = cast("dict[str, object]", value)
            name = found.get("setting")
            if set(found) == {"setting"} and name not in self._settings:
                msg = f"python.settings doesn't list {name}, so the code may not name it"
                raise HttpError(msg)
            for item in found.values():
                self._named(item)
        elif isinstance(value, list):
            for item in cast("list[object]", value):
                self._named(item)


def _imports(node: ast.AST) -> Sequence[str]:
    if isinstance(node, ast.Import):
        return [alias.name for alias in node.names]
    if isinstance(node, ast.ImportFrom):
        return ["." * node.level + (node.module or "")]
    return []


def _import_problem(node: ast.AST, allowed: frozenset[str]) -> str | None:
    for module in _imports(node):
        if module not in allowed:
            return f"may not import {module or 'a relative module'}"
    if isinstance(node, ast.ImportFrom):
        for alias in node.names:
            if alias.name == "*" or alias.name.startswith("_"):
                return f"may not import {alias.name}"
    return None


def _reach_problem(node: ast.AST) -> str | None:
    if isinstance(node, ast.Name) and (node.id in FORBIDDEN_NAMES or node.id.startswith("__")):
        return f"may not use {node.id}"
    read = [node.attr] if isinstance(node, ast.Attribute) else []
    if isinstance(node, ast.MatchClass):
        read = node.kwd_attrs
    for name in read:
        if INTERNAL_ATTRIBUTE.match(name):
            return f"may not read .{name}"
    return None


def check_code(trial: Trial) -> None:
    """Refuse code that breaks Dipper Connectors' rules, or lacks the function."""
    try:
        tree = ast.parse(trial.code)
    except SyntaxError as error:
        msg = f"{FILE} is not valid Python: line {error.lineno}: {error.msg}"
        raise PipeCodeError(msg) from None
    allowed = frozenset(trial.imports)
    for node in ast.walk(tree):
        problem = _import_problem(node, allowed) or _reach_problem(node)
        if problem is not None:
            msg = f"{FILE} line {getattr(node, 'lineno', 0)} {problem}"
            raise PipeCodeError(msg)
    defined = {
        node.name
        for node in tree.body
        if isinstance(node, ast.FunctionDef)
        and tuple(arg.arg for arg in node.args.args) == PARAMETERS
    }
    if trial.function not in defined:
        msg = f"{FILE} must define {trial.function} as def {trial.function}(http, since, until)"
        raise PipeCodeError(msg)


def _public(name: str) -> types.SimpleNamespace:
    """A module's public names, without the modules it imported."""
    module = importlib.import_module(name)
    names = ONLY.get(name) or [key for key in vars(module) if not key.startswith("_")]
    found = {key: cast("object", getattr(module, key)) for key in names}
    return types.SimpleNamespace(
        **{key: value for key, value in found.items() if not isinstance(value, types.ModuleType)}
    )


def _importer(allowed: frozenset[str]) -> Callable[..., object]:
    def load(name: str, *rest: object, **named: object) -> object:
        given = (*rest, None, None, None, 0)
        if named.get("level", given[3]) or name not in allowed:
            msg = f"A pipe's code may not import {name}"
            raise ImportError(msg)
        found = _public(name)
        if named.get("fromlist", given[2]) or "." not in name:
            return found
        top, _, part = name.partition(".")
        return types.SimpleNamespace(**{part: found, "__name__": top})

    return load


def _quiet(*_: object, **__: object) -> None:
    """The code's prints go nowhere, as in Dipper Connectors."""


def _scope(allowed: frozenset[str]) -> dict[str, object]:
    found = {name: cast("object", getattr(builtins, name)) for name in BUILTINS.split()}
    return {**found, "__import__": _importer(allowed), "print": _quiet, "HttpError": HttpError}


def _rows(found: object) -> Iterator[dict[str, object]]:
    if not isinstance(found, Iterable):
        msg = "A resource's function must yield its rows"
        raise PipeCodeError(msg)
    for item in cast("Iterable[object]", found):
        rows = cast("list[object]", item) if isinstance(item, list) else [item]
        for row in rows:
            if not isinstance(row, dict):
                msg = "A resource yields rows as dicts, or lists of dicts"
                raise PipeCodeError(msg)
            yield cast("dict[str, object]", row)


def _kind(value: object) -> str:
    """The column type dlt would find for a value, roughly."""
    kinds: Sequence[tuple[type, str]] = (
        (bool, "bool"),
        (int, "bigint"),
        (float, "double"),
        (str, "text"),
    )
    return next((kind for known, kind in kinds if isinstance(value, known)), "json")


def _columns(rows: Sequence[Mapping[str, object]]) -> dict[str, str]:
    columns: dict[str, str] = {}
    for row in rows:
        for name, value in row.items():
            if value is not None:
                columns.setdefault(name, _kind(value))
    return columns


def try_out(spec: str) -> str:
    """Run the trial `spec` describes, as JSON, and return what it yielded, as JSON.

    The answer holds the row count, each column's type, up to 5 sample rows, and each request the
    code made. An error in the code, or a broken rule, raises, and the run reports it.
    """
    trial = Trial.model_validate_json(spec)
    check_code(trial)
    http = Http(trial)
    rows: list[dict[str, object]] = []
    with tempfile.TemporaryDirectory() as folder:
        path = Path(folder) / FILE
        path.write_text(trial.code)
        scope = runpy.run_path(
            str(path),
            init_globals={"__builtins__": _scope(frozenset(trial.imports))},
            run_name="pipe",
        )
        function = cast("Callable[[Http, JsonValue, JsonValue], object]", scope[trial.function])
        for row in _rows(function(http, trial.since, trial.until)):
            rows.append(row)
            if len(rows) >= MAX_ROWS:
                break
    return json.dumps(
        {
            "rows": len(rows),
            "columns": _columns(rows),
            "sample": rows[:SAMPLE_ROWS],
            "requests": http.asked,
            "capped": len(rows) >= MAX_ROWS,
        },
        default=str,
    )
