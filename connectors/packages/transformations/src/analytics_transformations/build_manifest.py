"""Run dbt's parse callback with a build command's flags, never its executor.

Run in a separate process: dbt owns process-global flags and adapter state.
The pinned dbt CLI uses Click contexts for both the profile and Jinja flags.
"""

import sys
from collections.abc import Mapping
from pathlib import Path
from typing import cast

from dbt.cli.exceptions import CliException
from dbt.cli.main import build, cli, parse
from dbt.contracts.graph.manifest import Manifest
from dbt.contracts.graph.nodes import GenericTestNode

from analytics_transformations.build_from_parse import restored
from analytics_transformations.manifest_values import JSON_GRAPH


def _graph(manifest: Manifest) -> dict[str, dict[str, object]]:
    """Compare the Jinja graph except for dbt's two parser-only scratch
    fields. A project that reads them cannot opt in (dbt_settings)."""
    groups = cast(Mapping[str, Mapping[str, dict[str, object]]], manifest.flat_graph)
    graph: dict[str, dict[str, object]] = {}
    for group in groups.values():
        for key, fields in group.items():
            row = fields.copy()
            _ = row.pop("config_call_dict", None)
            _ = row.pop("unrendered_config_call_dict", None)
            graph[key] = row
    return graph


def _difference(original: Manifest, copy: Manifest) -> str:
    """A tuple config or YAML date can change type going through JSON.
    Compare what Jinja sees, including live test arguments and config,
    while we still have both the original and the restored parse."""
    before, after = _graph(original), _graph(copy)
    for key in before.keys() | after.keys():
        if before.get(key) != after.get(key):
            return f"graph entry {key} changed"
    for key, node in original.nodes.items():
        other = copy.nodes[key]
        if node.config != other.config:
            return f"configuration for {key} changed"
        if isinstance(node, GenericTestNode) and (
            not isinstance(other, GenericTestNode)
            or node.test_metadata.kwargs != other.test_metadata.kwargs
        ):
            return f"test arguments for {key} changed"
    return ""


def _verify(manifest: Manifest, args: list[str]) -> None:
    target = Path(args[args.index("--target-path") + 1])
    project = Path(args[args.index("--project-dir") + 1])
    copy = restored(str(target / "manifest.json"), project)
    reason = (
        _difference(manifest, copy)
        if copy is not None
        else "cannot restore this manifest"
    )
    if reason:
        _ = sys.stderr.write(f"dbt will parse again before executing SQL: {reason}.\n")
    else:
        (target / JSON_GRAPH).touch()


def main() -> None:
    """Exit as ``dbt`` does: an error dbt has already printed sets the exit
    code, with no traceback."""
    args = sys.argv[1:]
    verify = args[:1] == ["--verify-graph"]
    if verify:
        args = args[1:]
    try:
        with (
            cli.make_context("dbt", ["build"]) as parent,
            build.make_context("build", args.copy(), parent=parent) as context,
        ):
            context.obj = {"dbt_runner_command_args": ["build", *args]}
            manifest, _ = cast(tuple[Manifest, bool], parse.invoke(context))
            if verify:
                _verify(manifest, args)
    except CliException as error:
        sys.exit(error.exit_code)


if __name__ == "__main__":
    main()
