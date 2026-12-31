"""What decides whether a dbt command may reuse an earlier command's parse.

``conftest.py`` reuses a parsed manifest only for an equal key. A setting this
module doesn't know stays in the key, so it costs a parse, never a wrong reuse.
"""

import hashlib
import os
from collections.abc import Mapping
from pathlib import Path

from analytics_transformations.dbt_state import STATE_VARIABLE

Key = tuple[object, ...]

# Commands whose parse step depends only on the project, arguments, and
# environment. Docs, deps, and debug always run in full.
PARSING_COMMANDS = {
    "build",
    "source",
    "compile",
    "ls",
    "parse",
    "run",
    "run-operation",
    "seed",
    "show",
    "snapshot",
    "test",
}
# Options applied after parsing, mapped to whether they take several values.
UNPARSED_OPTIONS = {
    "--select": True,
    "-s": True,
    "--exclude": True,
    "--selector": False,
    "--indirect-selection": False,
    "--inline": False,
    "--target-path": False,
    "--log-path": False,
    "--args": False,
    "--state": False,
    "--defer-state": False,
    "--log-format": False,
    "--resource-type": True,
    "--output": False,
    "--output-keys": True,
}
# The same, for options that take no value.
UNPARSED_FLAGS = {
    "--cache-selected-only",
    "--defer",
    "--favor-state",
    "--no-defer",
    "--quiet",
}
UNPARSED_ENV = {
    "PYTEST_CURRENT_TEST",
    "DBT_LOG_PATH",
    "DBT_TARGET_PATH",
    # analytics-dbt already expands client.yaml into ANALYTICS_ENABLED_SOURCES,
    # ANALYTICS_REPORTING_TIME_ZONE, DBT_TARGET, and PGPASSWORD; dbt itself
    # never reads ANALYTICS_CLIENT_CONFIG, and tests write a fresh tmp_path copy.
    "ANALYTICS_CLIENT_CONFIG",
    # Dagster ops read the client repository outside dbt; dbt only sees the
    # extracted project directory, whose contents are hashed in the key.
    "ANALYTICS_CLIENT_REPO",
    # Only the Dagster ops read the folder that keeps each namespace's last
    # build; dbt gets a copy of it with --state, after parsing.
    STATE_VARIABLE,
}


def _files(directory: Path) -> tuple[tuple[str, bytes], ...]:
    found: list[tuple[str, bytes]] = []
    for root, dirs, names in os.walk(directory):
        dirs[:] = sorted(d for d in dirs if d not in {"target", "logs", "dbt_packages"})
        rel_root = os.path.relpath(root, directory)
        for name in sorted(names):
            path = Path(root) / name
            rel = name if rel_root == "." else f"{rel_root}/{name}"
            digest = hashlib.blake2b(path.read_bytes(), digest_size=16).digest()
            found.append((rel, digest))
    return tuple(found)


def manifest_key(arguments: list[str], env: Mapping[str, str]) -> Key | None:
    """Everything that can change what dbt parses, or None to always parse."""
    command = next((part for part in arguments if not part.startswith("-")), None)
    if command not in PARSING_COMMANDS:
        return None
    kept: list[str] = []
    dirs: dict[str, Path] = {}
    index = 0
    skip_macro = command == "run-operation"
    while index < len(arguments):
        part = arguments[index]
        index += 1
        if part == command or part in UNPARSED_FLAGS:
            continue
        if skip_macro and not part.startswith("-"):
            # The macro name of `dbt run-operation <macro>` is used after parsing.
            skip_macro = False
            continue
        if part in {"--project-dir", "--profiles-dir"} and index < len(arguments):
            dirs[part] = Path(arguments[index]).resolve()
            index += 1
            continue
        if part not in UNPARSED_OPTIONS:
            kept.append(part)
            continue
        index += 1
        while (
            UNPARSED_OPTIONS[part]
            and index < len(arguments)
            and not arguments[index].startswith("-")
        ):
            index += 1

    def directory(option: str, variable: str) -> Path:
        if option in dirs:
            return dirs[option]
        return Path(env.get(variable, ".")).resolve()

    project_dir = directory("--project-dir", "DBT_PROJECT_DIR")
    profiles_dir = directory("--profiles-dir", "DBT_PROFILES_DIR")
    variables = tuple(
        sorted(
            (name, Path(value).name if name == "DUCKDB_PATH" else value)
            for name, value in env.items()
            if name not in UNPARSED_ENV
            and name not in {"DBT_PROJECT_DIR", "DBT_PROFILES_DIR"}
        )
    )
    files = _files(project_dir)
    # A seed's node holds the absolute path of its project, where dbt reads it.
    seeded = any(name.endswith(".csv") for name, _ in files)
    return (
        tuple(kept),
        variables,
        files,
        _files(profiles_dir),
        str(project_dir) if seeded else "",
    )
