"""Hold a package's part of ``contract.json`` equal to its code, or rewrite it.

``contract.json`` lists what users of the toolkit may rely on (ADR 0042). Each
of its sections is described by one package's code:

* client-config: ``client_yaml``, every setting ``client.yaml`` accepts;
* ingestion: ``coverage``, ``startable_jobs``, ``schedule_tags``,
  ``secrets_folder``, ``client_pipes``, ``raw_look``, ``source_jobs`` and
  ``history_adoption``;
* transformations: ``staging``, every staging model with its columns, their
  types and their reviewed ``pii`` marks, and ``dbt_jobs``;
* ingestion and transformations: ``drop_jobs``, each its own jobs.

A test in that package builds its sections and gives them to this script as a
JSON object on standard input. The script fails when the file differs. With
``UPDATE_CONTRACT=1`` set it writes them instead. The two ``ducklake_*`` sections
and ``code_location_reload`` are written by hand. Tests hold the code to them,
including the code locations' restart in the CI smoke check.

Raw tables are not in the file: staging is what users read, and ``raw_look``
reads a raw dataset's tables from the warehouse. A change needs a CHANGELOG
entry. ``scripts/contract_changes.py`` finds one that breaks users (ADR 0076).
"""

import difflib
import json
import os
import re
import sys
from itertools import islice
from pathlib import Path
from typing import cast

CONTRACT = Path(__file__).resolve().parent.parent / "contract.json"
# A column as json.dumps prints it, over several lines. Coverage's have no pii.
COLUMN = re.compile(
    r'\{\n\s+("name": "[^"]*"),\n\s+("type": "[^"]*")'
    r'(?:,\n\s+("pii": (?:true|false)))?\n\s+\}'
)


def render(contract: dict[str, object]) -> str:
    """The text of ``contract.json``. A column takes one line, and so does each
    copy of the calendar under ``client_yaml.blocks.<block>.$defs``, so that the
    file stays below the 500 KB that a commit accepts."""
    client = cast(dict[str, object], contract["client_yaml"])
    definitions = {"calendar": client["calendar"]}
    expanded = json.dumps(definitions, indent=2).replace("\n", "\n        ")
    text = COLUMN.sub(_one_line, json.dumps(contract, indent=2))
    return (
        text.replace(f'"$defs": {expanded}', f'"$defs": {json.dumps(definitions)}')
        + "\n"
    )


def _one_line(column: re.Match[str]) -> str:
    return "{" + ", ".join(part for part in column.groups() if part) + "}"


def main() -> int:
    current = CONTRACT.read_text()
    contract = cast(dict[str, object], json.loads(current))
    expected = render({**contract, **cast(dict[str, object], json.load(sys.stdin))})
    if expected == current:
        return 0
    if os.environ.get("UPDATE_CONTRACT"):
        _ = CONTRACT.write_text(expected)
        return 0
    changed = difflib.unified_diff(
        current.splitlines(), expected.splitlines(), "contract.json", "code", n=1
    )
    _ = sys.stderr.write(
        "contract.json differs from the code. After a deliberate change, rerun this "
        "test with UPDATE_CONTRACT=1 and add a CHANGELOG entry:\n"
        + "\n".join(islice(changed, 40))
        + "\n"
    )
    return 1


if __name__ == "__main__":
    sys.exit(main())
