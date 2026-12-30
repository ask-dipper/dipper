"""How a person gets the key a settings form asks for, step by step.

Some tools make a person build an app before they have a key to enter. The
connector declares those steps beside its form (``SettingsFile.setup``), and
``contract.json`` publishes them, so a tool such as Dipper can walk a person
through them and then run ``check`` to say whether the saved key works.
"""

from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field


@dataclass(frozen=True)
class Choice:
    """Data a person can ask for, and the ``sources`` that load it.

    ``copies`` holds, by step, the values that step has them paste for it,
    such as the app's scopes.
    """

    id: str
    label: str
    about: str
    sources: tuple[str, ...]
    copies: Mapping[str, tuple[str, ...]] = field(
        default_factory=dict[str, tuple[str, ...]]
    )

    def record(self) -> dict[str, object]:
        return {
            "id": self.id,
            "label": self.label,
            "about": self.about,
            "sources": list(self.sources),
            "copies": {step: list(values) for step, values in self.copies.items()},
        }


@dataclass(frozen=True)
class Step:
    """One thing to do in the tool, as numbered ``lines``.

    A line puts what the person clicks in ``**``, spelled as the tool spells
    it, and ``{copy}`` where they paste the values. ``choices`` names the data
    the step is for; empty means all of it.
    """

    id: str
    title: str
    lines: tuple[str, ...]
    about: str = ""
    choices: tuple[str, ...] = ()

    def record(self) -> dict[str, object]:
        return {
            "id": self.id,
            "title": self.title,
            "about": self.about,
            "lines": list(self.lines),
            "choices": list(self.choices),
        }


@dataclass(frozen=True)
class Way:
    """One set of the form's fields that is enough to sign in. The steps lead
    to the first; a person who has another already skips them."""

    label: str
    fields: tuple[str, ...]


@dataclass(frozen=True)
class Reading:
    """What a person may paste for ``field``: ``pattern`` finds its first group
    in the lowercase text, and ``value`` holds ``{}`` where that goes."""

    field: str
    pattern: str
    value: str


@dataclass(frozen=True)
class SetupGuide:
    """The steps to a key, and the ``SourceJob`` named ``check`` that tests it.

    The job takes ``choices``, the chosen ids separated by commas, and reports
    ``checks``: a list of ``Check`` entries.
    """

    link_label: str
    link: str
    choices: tuple[Choice, ...]
    steps: tuple[Step, ...]
    ways: tuple[Way, ...]
    readings: tuple[Reading, ...]
    check: str

    def record(self) -> dict[str, object]:
        return {
            "link": {"label": self.link_label, "url": self.link},
            "choices": [choice.record() for choice in self.choices],
            "steps": [step.record() for step in self.steps],
            "ways": [
                {"label": way.label, "fields": list(way.fields)} for way in self.ways
            ],
            "readings": [
                {"field": each.field, "pattern": each.pattern, "value": each.value}
                for each in self.readings
            ],
            "check": self.check,
        }


CHECK_FIELDS = ("label", "state", "fix", "step")


@dataclass(frozen=True)
class Check:
    """One thing a key's test found. A failed one says what to do in ``fix``,
    and in ``step`` the step that does it, or nothing for the form itself."""

    label: str
    passed: bool
    fix: str = ""
    step: str = ""

    def record(self) -> dict[str, object]:
        return {
            "label": self.label,
            "state": "passed" if self.passed else "failed",
            "fix": self.fix,
            "step": self.step,
        }


def report(checks: Sequence[Check]) -> dict[str, list[dict[str, object]]]:
    return {"checks": [check.record() for check in checks]}
