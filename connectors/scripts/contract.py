"""Hold a package's part of ``contract.json`` equal to its code, or rewrite it.

``contract.json`` lists what users of the toolkit may rely on (ADR 0042). Each
of its sections is described by one package's code:

* client-config: ``client_yaml``, every setting ``client.yaml`` accepts;
* ingestion: ``coverage``, ``startable_jobs``, ``schedule_tags``,
  ``secrets_folder``, ``client_pipes``, ``raw_look``, ``function_results``,
  ``source_jobs`` and ``history_adoption``;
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


# In indented json.dumps output an object's closing brace is on its own
# line at the opening key's indentation. Newlines inside strings are escaped.
REPEATED_SCHEMA = re.compile(
    r'^( +)"(\$defs|schedule)": (\{\n.*?^\1\})', re.MULTILINE | re.DOTALL
)


def render(contract: dict[str, object]) -> str:
    """Keep each column and each repeated schedule or calendar definition on
    one line. The published contract must fit the 500 KB commit limit."""
    text = REPEATED_SCHEMA.sub(_compact_schema, json.dumps(contract, indent=2))
    return COLUMN.sub(_one_line, text) + "\n"


def _compact_schema(match: re.Match[str]) -> str:
    indent, name, value = match.groups()
    compact = json.dumps(json.loads(value), separators=(",", ":"))
    return f'{indent}"{name}": {compact}'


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
