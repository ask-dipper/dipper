"""One dbt build from a verified, uncompiled project (ADR 0117).

Runs once in a fresh process. The parent has compared the whole project and
its settings, and supplied its own copy of private build state. The shared
artifacts volume and dbt's partial parser file are never inputs here.
"""

import sys
from dataclasses import replace
from datetime import UTC, datetime
from pathlib import Path
from typing import Protocol

from dbt.artifacts.schemas.manifest import WritableManifest
from dbt.cli.exceptions import DbtUsageException
from dbt.cli.main import dbtRunner, dbtRunnerResult
from dbt.contracts.graph.manifest import Manifest
from dbt.contracts.graph.nodes import SeedNode
from dbt_common.events.functions import get_metadata_vars
from dbt_common.exceptions import DbtRuntimeError
from dbt_common.invocation import get_invocation_id, get_invocation_started_at


class _Runner(Protocol):
    """Only the positional command, not dbtRunner's untyped flag overrides."""

    def invoke(self, args: list[str]) -> dbtRunnerResult: ...


def _restore(path: str, project: Path) -> Manifest:
    saved = WritableManifest.read_and_check_versions(path)
    manifest = Manifest.from_writable_manifest(saved)
    # A checkout lives for one run. Only root-project seeds qualify.
    for node in manifest.nodes.values():
        if isinstance(node, SeedNode):
            if node.package_name != manifest.metadata.project_name:
                raise ValueError("Cannot relocate a package seed")
            node.root_path = str(project)
    # Like dbt's own external parser: graph.nodes must be available to Jinja.
    manifest.build_flat_graph()
    manifest.build_parent_and_child_maps()
    manifest.build_group_map()
    return manifest


def restored(path: str, project: Path) -> Manifest | None:
    """None if this parse cannot safely drive another command."""
    try:
        return _restore(path, project)
    except (DbtRuntimeError, OSError, TypeError, ValueError, LookupError):
        return None


def _runner(path: str, project: Path) -> _Runner:
    manifest = restored(path, project)
    if manifest is None:
        # No command has started yet. A failed build must never be replayed.
        _ = sys.stderr.write("Could not restore the dbt graph; parsing again.\n")
        return dbtRunner()

    def invocation(_event: object) -> None:
        # dbt assigns the new ID during preflight, after receiving the graph
        # and before sending its first event. Never reuse an old invocation.
        if manifest.metadata.invocation_id != get_invocation_id():
            manifest.metadata = replace(
                manifest.metadata,
                generated_at=datetime.now(UTC).replace(tzinfo=None),
                invocation_id=get_invocation_id(),
                invocation_started_at=get_invocation_started_at(),
                run_started_at=get_invocation_started_at(),
                env=get_metadata_vars(),
            )

    return dbtRunner(manifest=manifest, callbacks=[invocation])


def main() -> None:
    path, *args = sys.argv[1:]
    project = Path(args[args.index("--project-dir") + 1])
    result = _runner(path, project).invoke(["build", *args])
    if not result.success:
        if isinstance(result.exception, DbtUsageException):
            _ = sys.stderr.write(f"Encountered an error: {result.exception}\n")
        sys.exit(2 if result.exception is not None else 1)


if __name__ == "__main__":
    main()
