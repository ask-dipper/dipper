"""What a build can say of a model's refresh rule, why, and what a person must
then do (ADR 0123)."""

from collections.abc import Mapping
from dataclasses import dataclass
from datetime import datetime
from typing import Literal

# A project's on-run-end hook that reads each node's result sees fewer of them
# when a model waits. One whose SQL holds this comment has said it copes.
PARTIAL_BUILDS = "{# reads partial builds #}"
# The states of a model that a build leaves as it is.
LEFT = ("waiting", "stopped")
State = Literal["builds", "waiting", "stopped", "not_applied", "follows_loads"]
Why = Literal[
    # builds
    "not_built_before",
    "project_changed",
    "trigger_met",
    "tests_not_passed",
    "read_stopped",
    "rule_removed",
    "not_automatic",
    # builds, by reading all history again, or stopped
    "gap_too_long",
    # waiting
    "trigger_not_met",
    # stopped
    "last_read_unknown",
    # follows_loads: a limit on age holds nothing back
    "no_trigger",
    # not_applied
    "default_selector",
    "incremental_downstream",
    "no_state",
    "not_listed",
    "not_stored",
    "reread_unknown",
    "results_hook",
    "unknown_model",
    "unreadable_settings",
]
# What a person must do, for each reason that leaves something undone.
ADVICE: Mapping[str, str] = {
    "gap_too_long": (
        "Rows waited longer to reach it than the days its SQL reads again, so an "
        "ordinary build would leave them out. If all its rows can be recreated, "
        "set meta: {history_rebuildable: true} on it and it is rebuilt whole. If "
        "its SQL reads further back, correct reread_days."
    ),
    "last_read_unknown": (
        "Nothing records when it last read, so an ordinary build might leave rows "
        "out. If all its rows can be recreated, set meta: {history_rebuildable: "
        "true} on it. Otherwise check its newest rows, take its rule out for one "
        "build, and put the rule back."
    ),
    "default_selector": "The project has a default selector, which a hold replaces.",
    "incremental_downstream": (
        "An incremental model downstream would get rows late, and nothing says "
        "how many days its SQL reads again. Give that model a rule with "
        "reread_days too."
    ),
    "no_state": "ANALYTICS_DBT_STATE_PATH is not set, so no last read is kept.",
    "not_listed": (
        "Dipper Connectors can't see its table on Snowflake, which hides one with "
        "a quoted name, in another database, or of a special kind."
    ),
    "not_stored": "Only a table or an ordinary incremental model can wait.",
    "reread_unknown": "It is incremental and its rule gives no reread_days.",
    "results_hook": (
        "An on-run-end hook reads the run's results, and a build that leaves a "
        f"model waiting has fewer. Once the hook allows for that, put "
        f"{PARTIAL_BUILDS} in its SQL."
    ),
    "unknown_model": "The project has no enabled model with this name.",
    "unreadable_settings": (
        "The project reads a variable whose name only dbt can work out, or sets a "
        "flag such as warn_error, so its builds can't be compared or narrowed."
    ),
}


@dataclass(frozen=True)
class RuleState:
    """What one build did about one model's rule, or about a wait that
    outlived it. ``read_at`` is from when the model's data is, before this
    build, and None when nothing records it."""

    model: str
    id: str | None
    state: State
    why: Why
    waiting_for: tuple[str, ...] = ()
    period: str | None = None
    read_at: datetime | None = None

    @property
    def problem(self) -> str | None:
        """What a person should look at, or None."""
        wrong = self.state in ("stopped", "not_applied")
        return f"{self.model}: {ADVICE[self.why]}" if wrong else None
