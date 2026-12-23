"""Fail when ``contract.json`` breaks its users without a "Breaking:" entry.

``python3 scripts/contract_changes.py`` compares ``contract.json`` with the one
in the last release, the tag of the version in ``VERSION``. It names each thing
a user reads by name that is gone, renamed or retyped, each optional setting
made required, each new required one of a job or form that was there, and a new
version of the layout or of ``client.yaml``. Any of them needs an entry under
"## Unreleased" in ``CHANGELOG.md`` that starts with "Breaking:" (ADR 0076). It
cannot tell whether the entry is about that change: a reviewer does.

A tree that is a repository of its own, such as an exported copy, may have no
release tags. The check then says that it compared nothing, and passes. In a
folder of a larger repository, a missing tag fails: it was not fetched.
"""

import json
import subprocess
import sys
from pathlib import Path
from typing import cast

from release import TAG_PREFIX, breaking, entries, unreleased

CONTRACT = "contract.json"
# The JSON Schemas of client.yaml's blocks. A changed rule is not a changed
# name, and client_yaml.settings lists every setting they describe.
SCHEMAS = {"client_yaml.blocks", "client_yaml.calendar"}
# Keys whose value is text for a person, or tunes behavior.
NOT_NAMES = {
    *("label", "description", "rule", "pattern", "warnings", "hosts"),
    *("lane", "lanes", "default", "folder_default"),
}

# Numbers that say which layout a file has, not how a job is tuned.
LAYOUTS = {"format", "client_yaml.version"}


def members(value: object) -> dict[str, object] | None:
    """What an object or a list holds, by name; None for a single value."""
    if isinstance(value, dict):
        return cast(dict[str, object], value)
    if not isinstance(value, list):
        return None
    found: dict[str, object] = {}
    for item in cast(list[object], value):
        if isinstance(item, dict):
            fields = cast(dict[str, object], item)
            found[str(fields.get("name", fields))] = fields
        else:
            found[str(item)] = {}
    return found


def is_required(value: object) -> bool:
    fields = cast(dict[str, object], value) if isinstance(value, dict) else {}
    return fields.get("required") is True


def new_required(path: str, value: object) -> list[str]:
    """What an entry added to an existing job or form asks of its users: the
    entry itself, or each setting of a new step. A new job or form holds its
    own a level deeper, and nobody uses it yet."""
    added = {path: value}
    if isinstance(value, dict):
        fields = cast(dict[str, object], value)
        added.update({f"{path}.{name}": each for name, each in fields.items()})
    return [f"{name} is new and required" for name in added if is_required(added[name])]


def breaks(old: object, new: object, path: str = "") -> list[str]:
    """What a user of the old contract no longer finds in the new one."""
    if type(old) is not type(new):
        return [f"{path} is another type of value"]
    before, after = members(old), members(new)
    if before is not None and after is not None:
        found: list[str] = []
        for name, value in before.items():
            inner = f"{path}.{name}" if path else name
            # What a list holds is always a name, such as a column named label.
            if inner in SCHEMAS or (isinstance(old, dict) and name in NOT_NAMES):
                continue
            if name in after:
                found += breaks(value, after[name], inner)
            else:
                found.append(f"{inner} is gone")
        for name in after:
            if name not in before:
                found += new_required(f"{path}.{name}" if path else name, after[name])
        return found
    if path.endswith(".required") and new is True and old is False:
        return [f"{path.removesuffix('.required')} is now required"]
    if old != new and (isinstance(old, str) or path in LAYOUTS):
        return [f"{path} was {old}, and is now {new}"]
    return []


def git(*args: str) -> str | None:
    """What a git command prints, or None when it fails."""
    done = subprocess.run(["git", *args], capture_output=True, text=True)
    return done.stdout if done.returncode == 0 else None


def main() -> int:
    tag = f"{TAG_PREFIX}{Path('VERSION').read_text().strip()}"
    if git("rev-parse", "--verify", f"refs/tags/{tag}^{{commit}}") is None:
        if git("rev-parse", "--show-prefix") == "\n":
            print(
                f"No tag {tag} here, so {CONTRACT} is not compared with the last "
                "release."
            )
            return 0
        print(
            f"No tag {tag} here, so {CONTRACT} cannot be compared with the last "
            "release. Fetch it with: "
            f"git fetch origin 'refs/tags/{TAG_PREFIX}*:refs/tags/{TAG_PREFIX}*'",
            file=sys.stderr,
        )
        return 1
    released = git("show", f"refs/tags/{tag}:./{CONTRACT}")
    if released is None:
        print(f"{tag} has no {CONTRACT}.", file=sys.stderr)
        return 1
    found = breaks(
        cast(object, json.loads(released)),
        cast(object, json.loads(Path(CONTRACT).read_text())),
    )
    changes = entries(unreleased(Path("CHANGELOG.md").read_text()))
    if not found or any(breaking(entry) for entry in changes):
        return 0
    print(
        f"{CONTRACT} breaks users of {tag}:\n"
        + "\n".join(f"- {problem}" for problem in found)
        + "\nAdd an entry under '## Unreleased' in CHANGELOG.md that starts with "
        "'Breaking:' and names the upgrade step (ADR 0076).",
        file=sys.stderr,
    )
    return 1


if __name__ == "__main__":
    sys.exit(main())
