"""A job a source offers beside its loads, without naming an orchestrator.

Some of what a person needs from one source's API is not a table, such as the
list of a spreadsheet's tabs. The source declares it as a ``SourceJob``
(``SourceDeclaration.jobs``, ADR 0070); ``defs/source_jobs.py`` runs each one
as a Dagster job, and ``contract.json`` lists it under ``source_jobs``.
"""

from collections.abc import Callable, Mapping
from dataclasses import dataclass

# What a run reports, by name: text, or a list of entries JSON can hold.
type Reported = Mapping[str, str | list[dict[str, object]]]


@dataclass(frozen=True)
class SourceJob:
    """A lookup that only reads, startable by hand whether or not
    ``client.yaml`` lists the source.

    ``settings`` names each run setting, all required text, with its
    description. ``run`` takes the environment and those settings and returns
    a value for each name in ``reports``. It raises ``ValueError`` with a
    message for the person who started it. ``items`` names the fields of each
    entry of a reported list.
    """

    name: str
    step: str
    description: str
    settings: Mapping[str, str]
    run: Callable[[Mapping[str, str], Mapping[str, str]], Reported]
    reports: tuple[str, ...]
    items: Mapping[str, tuple[str, ...]]
    max_seconds: int
