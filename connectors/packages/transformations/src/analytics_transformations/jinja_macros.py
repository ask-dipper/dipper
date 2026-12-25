"""The macros in a dbt manifest, and which of them a piece of Jinja calls."""

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from functools import cached_property
from typing import cast

from dbt_common.clients.jinja import get_environment
from jinja2 import nodes

from analytics_transformations.layer_dependencies import TOOLKIT_PROJECT
from analytics_transformations.manifest_values import mapping, text


@dataclass(frozen=True)
class Macro:
    package: str
    name: str
    sql: str

    @property
    def shown(self) -> str:
        return f"{self.package}.{self.name}"

    @cached_property
    def template(self) -> nodes.Template:
        return parse_jinja(self.sql)

    @cached_property
    def definitions(self) -> list[nodes.Macro]:
        return list(self.template.find_all(nodes.Macro))


def parse_jinja(sql: str) -> nodes.Template:
    return get_environment(None, capture_macros=True).parse(sql)


@dataclass(frozen=True)
class Macros:
    """Every macro in the manifest, found as dbt finds one, or more widely."""

    root: str
    adapter: str
    named: Mapping[str, Sequence[Macro]]
    packages: frozenset[str]

    @property
    def built_in(self) -> frozenset[str]:
        return frozenset({"dbt", f"dbt_{self.adapter}"})

    def added(self, package: str) -> bool:
        """Whether ``package`` is one the project installs beside the toolkit."""
        return package not in {self.root, TOOLKIT_PROJECT, *self.built_in}

    def find(self, package: str | None, name: str, asker: str) -> list[Macro]:
        """The macros ``name`` can be, called bare from ``asker`` or as
        ``package.name``. dbt's own namespace holds its adapter's too."""
        if package is None:
            within = {asker, self.root, *self.built_in}
        else:
            within = self.built_in if package == "dbt" else {package}
        return [macro for macro in self.named.get(name, ()) if macro.package in within]

    def dispatched(self, name: str) -> list[Macro]:
        """Every version ``adapter.dispatch(name)`` can pick, in any package."""
        return [
            macro
            for prefix in ("default", self.adapter)
            for macro in self.named.get(f"{prefix}__{name}", ())
        ]

    def target(self, node: nodes.Node) -> tuple[str | None, str] | None:
        """The package and name ``node`` calls a macro by, if it does."""
        if isinstance(node, nodes.Name):
            return (None, node.name)
        if isinstance(node, nodes.Getattr) and isinstance(node.node, nodes.Name):
            base = node.node.name
            if base == "builtins":
                return (None, node.attr)
            return (base, node.attr) if base in self.packages else None
        return None

    def queries(self, node: nodes.Node, name: str) -> bool:
        found = self.target(node)
        return found is not None and found[1] == name and found[0] in (None, "dbt")

    def called(self, call: nodes.Call, asker: str) -> list[Macro] | None:
        """The macros ``call`` can be, or None when it calls no macro or one
        whose name isn't written out."""
        inner = call.node
        if isinstance(inner, nodes.Call):
            name = dispatched_name(inner)
            return self.dispatched(name) if isinstance(name, str) else None
        found = self.target(inner)
        return None if found is None else self.find(*found, asker) or None


def read_macros(manifest: Mapping[str, object]) -> Macros:
    metadata = mapping(manifest["metadata"])
    named: dict[str, list[Macro]] = {}
    for value in mapping(manifest["macros"]).values():
        entry = mapping(value)
        macro = Macro(
            text(entry["package_name"]), text(entry["name"]), str(entry["macro_sql"])
        )
        named.setdefault(macro.name, []).append(macro)
    packages = {macro.package for macros in named.values() for macro in macros}
    return Macros(
        text(metadata["project_name"]),
        text(metadata["adapter_type"]),
        named,
        frozenset(packages),
    )


def constant(node: nodes.Const) -> object:
    return cast(object, node.value)


def is_adapter(node: nodes.Node, method: str | None = None) -> bool:
    return (
        isinstance(node, nodes.Getattr)
        and isinstance(node.node, nodes.Name)
        and node.node.name == "adapter"
        and method in (None, node.attr)
    )


def dispatched_name(call: nodes.Call) -> str | bool:
    """The name ``adapter.dispatch(...)`` looks up; True when it is worked out
    as the SQL renders, False when ``call`` is no dispatch."""
    if not is_adapter(call.node, "dispatch"):
        return False
    given = [
        *call.args,
        *(each.value for each in call.kwargs if each.key == "macro_name"),
    ]
    name = given[0] if given else None
    looked_up = constant(name) if isinstance(name, nodes.Const) else None
    return looked_up if isinstance(looked_up, str) else True


def calls(call: nodes.Call, name: str) -> bool:
    return isinstance(call.node, nodes.Name) and call.node.name == name
