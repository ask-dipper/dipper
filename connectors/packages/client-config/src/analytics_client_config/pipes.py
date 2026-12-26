"""The client's own pipes that load on their own (ADR 0050).

``pipes`` in client.yaml lists them by name. Listing a pipe gives it a load
job; a ``schedule`` also gives it a schedule at the cadence ``refresh`` names,
no faster than ``PIPE_LANE``, and for a daily or weekly refresh at the time of
day ``at`` names (ADR 0063). An hourly refresh reads today, and ``audits.daily``
times the daily run beside it, as for a source (ADR 0077):

.. code-block:: yaml

    pipes:
      helpdesk:
        schedule:
          refresh: daily
          at: "00:00"

The pipe itself is ``pipes/<name>.yaml`` in the client repository (ADR 0049),
never read here.
"""

import re
from collections.abc import Callable
from dataclasses import dataclass

from analytics_client_config.lanes import PIPE_LANE
from analytics_client_config.reader import Reader
from analytics_client_config.schedules import Refresh, allowed_audit_slots, refresh

# A pipe's name, as its file, its settings file and its dataset carry it.
NAME = re.compile(r"[a-z][a-z0-9_]{0,39}")
PIPE_AUDITS = allowed_audit_slots(PIPE_LANE, windowed=True)


@dataclass(frozen=True)
class Pipe:
    """One listed pipe. ``schedule`` is when its schedule runs; None gives it
    no schedule, and its load runs only by hand."""

    schedule: Refresh | None


def parse_pipes(reader: Reader, claimed: Callable[[str], bool]) -> dict[str, Pipe]:
    """The listed pipes by name. ``claimed`` says whether a name is a
    source's or a connection's (``SourceRegistry.claims``)."""
    pipes: dict[str, Pipe] = {}
    for name in reader.names(NAME):
        if claimed(name):
            raise reader.error(
                "must not reuse the name of a source or a connection", name
            )
        pipe = reader.child(name)
        pipe.only("schedule")
        pipes[name] = Pipe(refresh(pipe, PIPE_LANE, audits=PIPE_AUDITS))
    return pipes
