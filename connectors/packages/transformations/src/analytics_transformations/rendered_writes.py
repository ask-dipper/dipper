"""Find what would write to the warehouse while dbt renders a node's SQL.

dbt renders a model's, a test's or a snapshot's Jinja with the warehouse's
write login, and a macro it calls can run SQL of its own then, on any table.
A scratch namespace doesn't hold that back: it only decides where dbt builds
the node itself. So a node's SQL may read as it renders, never write.

The check follows every macro a node can reach, whichever package or adapter
brought it, down to the three ways Jinja reaches the warehouse:

- ``adapter.<method>``: only the methods in ``ADAPTER_READS`` read;
- ``run_query(...)`` and ``{% call statement(...) %}``: only SQL that is sure
  to only read (``rendered_sql``), whatever its variables hold. SQL a macro is
  handed, as ``dbt_utils.get_single_value`` is, could do anything;
- a macro or method picked by a name worked out as it renders, such as
  ``context[name]``, which nobody can follow.

Anything else is reported, so a macro no one has reviewed is refused rather
than trusted. A name that several macros share counts as each of them.

A project's own hooks and custom materializations exist to write, and its files
say so where the project declares them, so they may. They may not reach an added
package's writing macro through a macro of the project's, which would hide it. An
added package's hooks, materializations and Python models run whatever that
package says, so they are refused. The toolkit's hooks are its own.

Like ``compiled_reads``, this guards against a draft that writes by mistake or
by a macro nobody read closely. It is not a security boundary against a package
written to deceive it. Run it on a parsed manifest: dbt runs no SQL to parse.
"""

import re
from collections.abc import Iterable, Iterator, Mapping
from dataclasses import dataclass, field
from typing import cast

from jinja2 import nodes
from jinja2.exceptions import TemplateSyntaxError

from analytics_transformations.jinja_macros import (
    Macro,
    Macros,
    calls,
    dispatched_name,
    is_adapter,
    parse_jinja,
    read_macros,
)
from analytics_transformations.manifest_values import Problem, mapping, sequence, text
from analytics_transformations.rendered_sql import RenderedSql

RULE = "rendered_writes"
# The adapter's methods that only read, or only work out text.
ADAPTER_READS = frozenset(
    {
        "Column",
        "Relation",
        "behavior",
        "check_schema_exists",
        "config",
        "dispatch",
        "get_columns_in_relation",
        "get_columns_in_table",
        "get_missing_columns",
        "get_relation",
        "is_ducklake",
        "is_motherduck",
        "list_relations",
        "list_schemas",
        "quote",
        "quote_as_configured",
        "type",
        "warn_once",
    }
)
# dbt's own macros that run SQL.
QUERIES = frozenset({"run_query", "statement"})
# What reaches a macro by a name worked out as it renders, or renders text as Jinja.
UNFOLLOWED = frozenset({"adapter", "builtins", "context", "render", *QUERIES})
HOOKS = ("pre-hook", "post-hook")
HOOK_SETTINGS = frozenset({"pre_hook", "post_hook", "sql_header"})
# dbt-duckdb's, which writes a file wherever the model's location says.
ELSEWHERE = frozenset({"external"})
BUILT = ("model", "seed", "snapshot", "test")

_JINJA = re.compile(r"\{[{%]")


@dataclass(frozen=True)
class _Write:
    """What writes, and the macros that lead to it, the node's own call first."""

    what: str
    through: tuple[Macro, ...] = ()


@dataclass
class _Walk:
    """Follows what one node can reach, each macro once."""

    macros: Macros
    seen: set[Macro] = field(default_factory=set[Macro])

    def code(self, sql: str, package: str) -> Iterator[_Write]:
        """What ``sql``, a node's own, writes as it renders."""
        try:
            template = parse_jinja(sql)
        except TemplateSyntaxError as error:
            yield _Write(f"holds Jinja the check cannot parse ({error.message})")
            return
        yield from self._template(template, package, ())

    def macro(self, macro: Macro, through: tuple[Macro, ...] = ()) -> Iterator[_Write]:
        if macro not in self.seen:
            self.seen.add(macro)
            yield from self._template(macro.template, macro.package, (*through, macro))

    def _template(
        self, template: nodes.Template, package: str, through: tuple[Macro, ...]
    ) -> Iterator[_Write]:
        waiting: list[nodes.Node] = [template]
        while waiting:
            node = waiting.pop()
            found, inner = self._visit(node, template, package, own=not through)
            for each in found:
                if isinstance(each, Macro):
                    yield from self.macro(each, through)
                else:
                    yield _Write(each, through)
            waiting.extend(inner)

    def _visit(
        self, node: nodes.Node, template: nodes.Template, package: str, *, own: bool
    ) -> tuple[Iterable[Macro | str], Iterable[nodes.Node]]:
        """What ``node`` calls or does, and the nodes within it left to read."""
        macros = self.macros
        inside = list(node.iter_child_nodes())
        sql = RenderedSql(macros, template, package)
        match node:
            case nodes.CallBlock() if macros.queries(node.call.node, "statement"):
                ran = [] if sql.reads(node.body) else ["runs SQL that may write"]
                return ran, [*node.call.args, *node.call.kwargs, *node.body]
            case nodes.Call() if macros.queries(node.node, "run_query"):
                given = [*node.args, *(each.value for each in node.kwargs)]
                ran = [] if sql.reads(given) else ["runs SQL that may write"]
                return ran, given
            case nodes.Call() if (name := dispatched_name(node)) is not False:
                if isinstance(name, str):
                    return macros.dispatched(name), [*node.args, *node.kwargs]
                return ["picks a macro by a name it works out"], inside
            case nodes.Call() if not own and calls(node, "config"):
                hooks = [each for each in node.kwargs if each.key in HOOK_SETTINGS]
                hidden = node.args or node.dyn_args or node.dyn_kwargs
                return (["sets a hook"] if hooks or hidden else []), inside
            case nodes.Getattr() if is_adapter(node):
                safe = node.attr in ADAPTER_READS
                return ([] if safe else [f"calls adapter.{node.attr}"]), []
            case nodes.Filter() if node.name == "attr":
                return ["picks a method by a name it works out"], inside
            case nodes.Name() if node.ctx != "load":
                return [], []
            case _:
                target = macros.target(node)
                if target is None:
                    return [], inside
                return self._named(*target, package), []

    def _named(
        self, package: str | None, name: str, asker: str
    ) -> Iterable[Macro | str]:
        """What ``name`` can be, where it isn't one of the calls read above."""
        known = name in UNFOLLOWED or name in self.macros.packages
        if package in (None, "dbt") and known:
            return [f"uses {name} in a way nobody can follow"]
        return self.macros.find(package, name, asker)


def _strings(value: object) -> Iterator[str]:
    if isinstance(value, str):
        yield value
    elif isinstance(value, dict):
        for inner in mapping(cast(object, value)).values():
            yield from _strings(inner)
    elif isinstance(value, list):
        for inner in sequence(cast(object, value)):
            yield from _strings(inner)


def _hooks(config: Mapping[str, object]) -> list[str]:
    return [
        text(mapping(hook)["sql"])
        for kind in HOOKS
        for hook in sequence(config.get(kind) or [])
    ]


def _own_code(node: Mapping[str, object]) -> list[str]:
    """The Jinja that renders as dbt builds ``node``, but for its hooks: its
    SQL, and settings and test arguments that dbt renders then too."""
    config = mapping(node.get("config") or {})
    settings = {key: value for key, value in config.items() if key not in HOOKS}
    given = [settings, node.get("test_metadata")]
    return [str(node.get("raw_code") or ""), *filter(_JINJA.search, _strings(given))]


def _hides_package(macros: Macros, write: _Write) -> bool:
    """Whether a macro of the project's leads to an added package's write."""
    packages = [macro.package for macro in write.through]
    return (
        bool(packages)
        and macros.added(packages[-1])
        and any(not macros.added(package) for package in packages)
    )


def _materialization(macros: Macros, node: Mapping[str, object]) -> Iterator[_Write]:
    """What a node's materialization writes beside the node's own relation.
    dbt takes the project's version of one before its own, and its own before
    an added package's."""
    kind = str(mapping(node.get("config") or {}).get("materialized") or "")
    if kind in ELSEWHERE:
        yield _Write(f"is materialized as {kind}, which writes a file anywhere")
    found = [
        macro
        for suffix in ("default", macros.adapter)
        for macro in macros.named.get(f"materialization_{kind}_{suffix}", ())
    ]
    own = [macro for macro in found if macro.package == macros.root]
    walk = _Walk(macros)
    for macro in own:
        yield from (each for each in walk.macro(macro) if _hides_package(macros, each))
    if found and all(macros.added(macro.package) for macro in found):
        yield _Write(f"is materialized as {kind}, which {found[0].package} defines")


def _node_writes(macros: Macros, node: Mapping[str, object]) -> Iterator[_Write]:
    package = text(node["package_name"])
    added = macros.added(package)
    hooks = _hooks(mapping(node.get("config") or {}))
    if node["resource_type"] == "operation":
        hooks = [str(node.get("raw_code") or "")]
    elif node["resource_type"] not in BUILT:
        return
    else:
        yield from _materialization(macros, node)
        if node.get("language") == "python":
            # A Python model's code is no Jinja, and runs with the same login.
            if added:
                yield _Write("is a Python model, which can run anything")
        else:
            walk = _Walk(macros)
            for sql in _own_code(node):
                yield from walk.code(sql, package)
    if hooks and added:
        yield _Write(f"is a hook or has one, which {package} runs as it likes")
        return
    walk = _Walk(macros)
    for sql in hooks:
        yield from (
            each for each in walk.code(sql, package) if _hides_package(macros, each)
        )


def _unit_test_writes(macros: Macros, test: Mapping[str, object]) -> Iterator[_Write]:
    walk = _Walk(macros)
    given = [test.get(key) for key in ("given", "expect", "overrides")]
    for sql in filter(_JINJA.search, _strings(given)):
        yield from walk.code(sql, text(test["package_name"]))


def _said(name: str, write: _Write) -> str:
    if not write.through:
        return f"{name} {write.what}"
    first, last = write.through[0], write.through[-1]
    led = "" if first == last else f", which leads to {last.shown}"
    return f"{name} calls {first.shown}{led}, which {write.what}"


def rendered_write_problems(data: object) -> list[Problem]:
    """A problem for each macro or setting that would let a node write
    anything but its own relation as dbt builds it."""
    manifest = mapping(data)
    macros = read_macros(manifest)
    entries = [
        (id_, mapping(value), _node_writes)
        for id_, value in mapping(manifest["nodes"]).items()
    ]
    entries += [
        (id_, mapping(value), _unit_test_writes)
        for id_, value in mapping(manifest.get("unit_tests") or {}).items()
    ]
    problems = {
        Problem(
            RULE,
            id_,
            f"{_said(text(node['name']), write)}; dbt renders it with the "
            "warehouse's write login, even in a check, so it may only read",
        )
        for id_, node, writes in entries
        for write in writes(macros, node)
    }
    return sorted(problems)
