"""What users of the toolkit may rely on in the transformations code location:
the jobs that may be started by hand, with each op's run settings, what a check
of a draft reports, and which jobs delete (ADR 0061).

These tests keep ``dbt_jobs`` and this package's part of ``drop_jobs`` in the
repository's ``contract.json`` equal to the definitions
(``scripts/contract.py``). After a deliberate change, review the diff and
regenerate with::

    UPDATE_CONTRACT=1 uv run pytest tests/test_jobs_contract.py
"""

import json
from pathlib import Path
from typing import cast

from analytics_client_config.model_refresh import SETTING, model_refresh_schema
from analytics_client_config.run_tags import (
    DBT_SCOPE,
    JOB_ROLE,
    LOADS_RAW,
    RUN_LANE,
    STARTABLE,
)
from dagster._config import ConfigType, ConfigTypeKind
from dagster._config import Field as DagsterField

from analytics_transformations import build_evidence
from analytics_transformations.definitions import defs
from analytics_transformations.defs import (
    dbt_build,
    dbt_check,
    dbt_check_drop,
    dbt_model_drop,
    dbt_rules,
)
from analytics_transformations.refresh_report import refresh_contract
from analytics_transformations.refresh_states import PARTIAL_BUILDS
from tests.contract import hold, section

# When a model with a refresh rule is due, by worked example (ADR 0123).
DECISIONS = Path(__file__).with_name("refresh_cases.json")
# Each drop job and what its run reports.
DROP_METADATA = {
    dbt_check_drop.JOB_NAME: dbt_check_drop.METADATA,
    dbt_model_drop.JOB_NAME: dbt_model_drop.METADATA,
}


def type_name(kind: ConfigType) -> str:
    """A setting's type as an API client sends it: String, Int or Bool."""
    inner = kind.type_params
    if kind.kind in (ConfigTypeKind.NONEABLE, ConfigTypeKind.SCALAR_UNION) and inner:
        return type_name(inner[0])
    assert kind.given_name is not None
    return kind.given_name


def settings(node: object) -> dict[str, dict[str, object]]:
    """The run settings of one op, read from Dagster's untyped config schema."""
    schema = getattr(node, "config_schema", None)
    fields = cast(
        dict[str, DagsterField],
        getattr(getattr(schema, "config_type", None), "fields", None) or {},
    )
    return {
        name: {
            "type": type_name(declared.config_type),
            "required": bool(declared.is_required),
        }
        for name, declared in fields.items()
    }


def jobs() -> dict[str, dict[str, dict[str, dict[str, object]]]]:
    loaded = defs()
    found: dict[str, dict[str, dict[str, dict[str, object]]]] = {}
    for job in loaded.resolve_all_job_defs():
        if not STARTABLE.items() <= job.tags.items():
            continue
        assert job.description, f"{job.name} says nothing of what it does"
        ops = {node.name: settings(node) for node in job.all_node_defs}
        found[job.name] = {op: fields for op, fields in ops.items() if fields}
    return dict(sorted(found.items()))


def test_only_the_project_build_is_offered_as_a_build() -> None:
    assert {
        job.name: job.tags.get(JOB_ROLE)
        for job in defs().resolve_all_job_defs()
        if STARTABLE.items() <= job.tags.items()
    } == {
        "dbt_build": "build",
        "dbt_check": "check",
        "dbt_rules": "check",
        "dbt_history_trim_check": "check",
        "dbt_check_drop": "maintenance",
        "dbt_model_drop": "maintenance",
    }


def test_no_job_here_says_it_loads_raw_data() -> None:
    """Loads carry both tags, and all of them are in ingestion (ADR 0101)."""
    assert {
        job.name
        for job in defs().resolve_all_job_defs()
        for tags in (job.tags, job.run_tags)
        if tags.get(JOB_ROLE) == "load" or LOADS_RAW.keys() & tags.keys()
    } == set()


def rule_examples() -> list[dict[str, object]]:
    """Each different rule the worked decisions use, under the first one's name."""
    cases = cast("list[dict[str, object]]", json.loads(DECISIONS.read_text()))
    found: dict[str, dict[str, object]] = {}
    for case in cases:
        found.setdefault(
            json.dumps(case["rule"]), {"name": case["name"], "rule": case["rule"]}
        )
    return list(found.values())


def test_the_contracts_jobs_match_the_code() -> None:
    # A check reports the same labels whether it passes or fails.
    report = dbt_check.Report(None, "", (), config_from_ref=False)
    labels = list(report.metadata())
    record = {
        "scope": DBT_SCOPE,
        "tag": STARTABLE,
        "metadata": {
            dbt_build.JOB_NAME: [build_evidence.LABEL],
            dbt_check.JOB_NAME: labels,
            dbt_rules.JOB_NAME: labels,
        },
        "model_results": build_evidence.contract(),
        "model_refresh": {
            "setting": f"dbt.{SETTING}",
            "enforced": True,
            "partial_builds_comment": PARTIAL_BUILDS,
            **refresh_contract(),
            "entry": model_refresh_schema(),
            "examples": rule_examples(),
        },
        "jobs": jobs(),
    }
    hold(dbt_jobs=record)


def drop_jobs() -> dict[str, dict[str, object]]:
    found = jobs()
    return {
        name: {
            "settings": found[name],
            "lane": defs().resolve_job_def(name).tags[RUN_LANE],
            "metadata": list(metadata),
        }
        for name, metadata in sorted(DROP_METADATA.items())
    }


def test_the_contracts_drop_jobs_match_the_code() -> None:
    record = section("drop_jobs")
    # Ingestion holds the other jobs to its own code.
    listed = cast(dict[str, object], record["jobs"])
    others = {name: job for name, job in listed.items() if not name.startswith("dbt_")}
    hold(drop_jobs={**record, "jobs": dict(sorted({**others, **drop_jobs()}.items()))})
