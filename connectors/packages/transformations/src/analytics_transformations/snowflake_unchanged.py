"""Plan a Snowflake sensor run from the same project's parse and live inputs.

Only the packaged inventory macro runs here. Nothing from the client, the
kept manifest or the state directory is evaluated as a template or query.
The usual project comparison, selector and inventory still decide what runs.
A changed project or unknown input takes the usual path. With work to do,
dbt build parses the project itself and compares it with the old manifest.
Never persist dbt's partial-parse cache (it contains environment values).
"""

import re
from collections.abc import Mapping
from dataclasses import dataclass, replace
from pathlib import Path

import jinja2
from snowflake.connector import Error, SnowflakeConnection

from analytics_transformations.dbt_after_loads import AfterLoads, unchanged
from analytics_transformations.dbt_runs import Unloaded, inventory
from analytics_transformations.dbt_state import (
    CHANGED,
    MANIFEST,
    TOOLKIT_PACKAGE,
    KeptBuild,
    narrowable,
)
from analytics_transformations.manifest_values import mapping, read_json

PACKAGE = Path(__file__).parent / "dbt"


def trusted_profile(env: Mapping[str, str]) -> bool:
    """Opt in only for the toolkit's packaged Snowflake settings and SQL."""
    return (
        env.get("SNOWFLAKE_DBT_STATIC_PARSE") == "1"
        and bool(env.get("SNOWFLAKE_DATABASE"))
        and PACKAGE.is_dir()
        and Path(env.get("DBT_PROFILES_DIR", "")).resolve() == PACKAGE.resolve()
        and Path(env.get("ANALYTICS_TOOLKIT_DBT", "")).resolve() == PACKAGE.resolve()
    )


def _supported(manifest: object) -> bool:
    graph = mapping(manifest)
    if mapping(graph["metadata"]).get("adapter_type") != "snowflake":
        return False
    if graph.get("functions") or not narrowable(manifest):
        return False
    # A hook may have work of its own even if all nodes can be left in place.
    for raw in mapping(graph["nodes"]).values():
        node = mapping(raw)
        if (
            node["resource_type"] == "operation"
            and node.get("package_name") != TOOLKIT_PACKAGE
        ):
            return False
    # dbt resolves named connections. Don't reimplement that resolution here.
    return not any(
        mapping(mapping(source).get("meta") or {}).get("connections")
        for source in mapping(graph["sources"]).values()
    )


@dataclass(frozen=True)
class Reuse:
    """A plan made without separate dbt parse and run-operation commands."""

    manifest: object
    inventory: Unloaded
    plan: AfterLoads

    @property
    def idle(self) -> bool:
        # There are no functions and the exact same files rendered this graph.
        # Even a single test with no declared inputs rules out an early finish.
        return self.plan.narrowing.select == (CHANGED, "resource_type:function")


def live_inventory(env: Mapping[str, str], manifest: object) -> Unloaded:
    """Run the exact same catalog and table-token queries as the dbt operation."""
    database = env["SNOWFLAKE_DATABASE"]
    sql = (PACKAGE / "macros/snowflake_inventory.sql").read_text()
    template = jinja2.Environment(extensions=["jinja2.ext.do"]).from_string(
        sql + "{{ snowflake__analytics_table_inventory() }}"
    )
    lines: list[str] = []
    warehouse = env.get("SNOWFLAKE_DBT_WAREHOUSE") or env["SNOWFLAKE_WAREHOUSE"]
    with (
        SnowflakeConnection(
            account=env["SNOWFLAKE_ACCOUNT"],
            user=env["SNOWFLAKE_USER"],
            role=env["SNOWFLAKE_ROLE"],
            database=database,
            warehouse=warehouse,
            private_key_file=env["SNOWFLAKE_PRIVATE_KEY_PATH"],
            login_timeout=15,
            network_timeout=30,
            session_parameters={"STATEMENT_TIMEOUT_IN_SECONDS": 30},
        ) as connection,
        connection.cursor() as cursor,
    ):

        def query(statement: str) -> dict[str, object]:
            _ = cursor.execute(statement)
            return {"rows": cursor.fetchall()}

        _ = template.render(
            graph=manifest,
            target={"database": database},
            modules={"re": re},
            run_query=query,
            print=lines.append,
        )
    return inventory("\n".join(lines))


def reuse(
    env: Mapping[str, str], files: str, kept: KeptBuild | None, day: str
) -> Reuse | None:
    """Check a kept build already matched by settings, or fall back to dbt."""
    if kept is None or kept.failed_tests or kept.skipped:
        return None
    if not files or kept.files != files or kept.day != day:
        return None
    manifest = read_json(kept.folder / MANIFEST)
    if not _supported(manifest):
        return None
    try:
        now = live_inventory(env, manifest)
    except (Error, OSError, ValueError, KeyError, TypeError, jinja2.TemplateError):
        # dbt reports a warehouse failure as usual if the next read fails too.
        return None
    # A missing input requires dbt's full check for unloaded toolkit staging.
    sources = mapping(mapping(manifest)["sources"])
    if not now.tracked or not all(now.loads.get(key) for key in sources):
        return None
    # Every project and package CSV was compared by content in the digest.
    seeds = {key: value for key, value in kept.loads.items() if key.startswith("seed.")}
    now = replace(now, loads={**now.loads, **seeds}, day=day, files=files)
    return Reuse(manifest, now, unchanged(manifest, kept, now))
