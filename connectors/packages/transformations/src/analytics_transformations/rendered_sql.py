"""Whether SQL that a macro runs as it renders is sure to read only.

It must open with a word in ``READ_WORDS`` whatever its variables hold, be one
statement and, if it opens with ``with``, change nothing.
"""

import re
from collections.abc import Iterable, Sequence
from dataclasses import dataclass, field

from jinja2 import nodes

from analytics_transformations.jinja_macros import Macro, Macros, calls, constant

# What a statement that only reads can open with.
READ_WORDS = frozenset({"select", "with", "show", "describe", "desc"})

_COMMENTS = re.compile(r"--[^\n]*|/\*.*?\*/", re.DOTALL)
_CHANGES = re.compile(r"\b(insert|update|delete|merge)\b", re.IGNORECASE)


@dataclass
class _Opening:
    """The words the text some Jinja writes can open with; None is a word nobody
    can know. ``blank`` is whether it can write nothing, so what follows it opens."""

    words: set[str | None] = field(default_factory=set[str | None])
    blank: bool = False


@dataclass
class RenderedSql:
    """Works out whether SQL a macro runs is sure to read only."""

    macros: Macros
    template: nodes.Template
    package: str
    literals: list[str] = field(default_factory=list[str])
    entered: set[Macro | str] = field(default_factory=set["Macro | str"])

    def reads(self, body: Sequence[nodes.Node]) -> bool:
        opening = self._each(body, returns=False)
        words = opening.words
        if not words or not words <= READ_WORDS or opening.blank:
            return False
        for node in body:
            self._collect(node)
        said = [_COMMENTS.sub(" ", literal) for literal in self.literals]
        changes = "with" in words and any(map(_CHANGES.search, said))
        return not changes and not any(";" in literal for literal in said)

    def _collect(self, node: nodes.Node) -> None:
        for found in (node, *node.find_all((nodes.TemplateData, nodes.Const))):
            if not isinstance(found, (nodes.TemplateData, nodes.Const)):
                continue
            value: object = (
                found.data if isinstance(found, nodes.TemplateData) else constant(found)
            )
            if isinstance(value, str):
                self.literals.append(value)

    def _each(self, body: Iterable[nodes.Node], *, returns: bool) -> _Opening:
        """What ``body`` opens with, one node after another. With ``returns``
        it is a macro's, whose text is what it returns."""
        words: set[str | None] = set()
        for node in body:
            found = self._one(node, returns=returns)
            words |= found.words
            if not found.blank:
                return _Opening(words)
        return _Opening(words, blank=True)

    def _either(self, bodies: Iterable[_Opening]) -> _Opening:
        found = list(bodies)
        words = {word for each in found for word in each.words}
        return _Opening(words, blank=any(each.blank for each in found))

    def _one(self, node: nodes.Node, *, returns: bool) -> _Opening:
        match node:
            case nodes.Output():
                return self._each(node.nodes, returns=returns)
            case nodes.If():
                rest = [each.body for each in node.elif_]
                return self._either(
                    self._each(body, returns=returns)
                    for body in (node.body, *rest, node.else_)
                )
            case nodes.For():
                return _Opening(
                    self._each(node.body, returns=returns).words, blank=True
                )
            case nodes.Assign() | nodes.AssignBlock() | nodes.ExprStmt():
                if returns and isinstance(node, nodes.ExprStmt):
                    return self._done(node.node)
                return _Opening(blank=True)
            case _:
                return self._text(node, returns=returns)

    def _done(self, node: nodes.Node) -> _Opening:
        """What ``{% do ... %}`` in a macro's body gives: only a return's."""
        returned = isinstance(node, nodes.Call) and calls(node, "return")
        return self._text(node, returns=True) if returned else _Opening(blank=True)

    def _text(self, node: nodes.Node, *, returns: bool) -> _Opening:
        match node:
            case nodes.TemplateData():
                return _word(node.data)
            case nodes.Const():
                return _word(str(constant(node)))
            case nodes.Concat():
                return self._each(node.nodes, returns=returns)
            case nodes.Add():
                return self._each((node.left, node.right), returns=returns)
            case nodes.Mod():
                return self._text(node.left, returns=returns)
            case nodes.CondExpr() if node.expr2 is not None:
                either = (node.expr1, node.expr2)
                return self._either(
                    self._text(each, returns=returns) for each in either
                )
            case nodes.Filter() if node.node is not None and node.name in _KEEPS_START:
                return self._text(node.node, returns=returns)
            case nodes.Name():
                return self._variable(node.name)
            case nodes.Call():
                return self._call(node, returns=returns)
            case _:
                return _Opening({None})

    def _variable(self, name: str) -> _Opening:
        """What every ``{% set %}`` of ``name`` in the macro gives it, unless
        something else can: an argument, or a loop."""
        given = [
            found.name
            for owner in self.template.find_all(
                (nodes.Macro, nodes.CallBlock, nodes.For)
            )
            for held in (
                [owner.target] if isinstance(owner, nodes.For) else list(owner.args)
            )
            for found in (
                [held] if isinstance(held, nodes.Name) else held.find_all(nodes.Name)
            )
        ]
        if name in given or name in self.entered:
            return _Opening({None})
        self.entered.add(name)
        found: list[_Opening] = []
        for each in self.template.find_all((nodes.Assign, nodes.AssignBlock)):
            names = [each.target, *each.target.find_all(nodes.Name)]
            if not any(isinstance(n, nodes.Name) and n.name == name for n in names):
                continue
            self._collect(each)
            if not isinstance(each.target, nodes.Name):
                found.append(_Opening({None}))
            elif isinstance(each, nodes.AssignBlock):
                found.append(self._each(each.body, returns=False))
            else:
                found.append(self._text(each.node, returns=False))
        self.entered.discard(name)
        return self._either(found) if found else _Opening({None})

    def _call(self, call: nodes.Call, *, returns: bool) -> _Opening:
        if calls(call, "return"):
            # Within the SQL itself, a return leaves the macro with none run.
            return self._each(call.args, returns=True) if returns else _Opening()
        if calls(call, "log"):
            return _Opening(blank=True)
        inner = call.node
        if isinstance(inner, nodes.Getattr):
            if inner.attr == "raise_compiler_error":
                return _Opening()
            if inner.attr in _KEEPS_START:
                return self._text(inner.node, returns=returns)
        found = self.macros.called(call, self.package)
        if not found:
            return _Opening({None})
        return self._either(map(self._macro, found))

    def _macro(self, macro: Macro) -> _Opening:
        if macro in self.entered:
            return _Opening({None})
        within = RenderedSql(
            self.macros,
            macro.template,
            macro.package,
            self.literals,
            {*self.entered, macro},
        )
        for definition in macro.definitions:
            within._collect(definition)
        return self._either(
            within._each(definition.body, returns=True)
            for definition in macro.definitions
        )


# The filters and methods that leave how text opens as it was.
_KEEPS_START = frozenset({"format", "strip", "trim", "lower", "upper", "string"})


def _word(data: str) -> _Opening:
    plain = _COMMENTS.sub(" ", data).strip().lstrip("(").lstrip()
    if not plain:
        return _Opening(blank=True)
    found = re.match(r"[A-Za-z]+\b", plain)
    return _Opening({found[0].lower() if found else None})
