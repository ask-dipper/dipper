"""Fail when a tracked file names a client.

The repository is public. A client's name, store handle or warehouse codes put
in a fixture, a flag or a guide stays in its history, so fixtures use made-up
values. `client-identifiers.sha256` holds the SHA-256 of each lowercase
identifier rather than the identifier, so the list does not publish what it
guards. A short identifier's hash can be guessed; the list keeps names out of
search results and casual reading, not out of reach of a determined reader.

A file names a client when some run of letters and digits in it, lowercased,
contains a listed identifier: `ACMEPA` contains `acme`. The path of every tracked
file counts too, also where the file itself is not text that can be read.

Add an identifier with `python3 scripts/client_identifiers.py --add`, which
reads it from standard input so it never reaches the shell history.
"""

import hashlib
import re
import subprocess
import sys
from collections.abc import Iterable, Mapping
from contextlib import suppress
from pathlib import Path

DENYLIST = Path("client-identifiers.sha256")
RUN = re.compile(r"[a-z0-9]+")


def digest(text: str) -> str:
    return hashlib.sha256(text.encode()).hexdigest()


def read_denylist(text: str) -> dict[int, set[str]]:
    """Map each identifier length to the digests of that length."""
    listed: dict[int, set[str]] = {}
    for line in text.splitlines():
        fields = line.split()
        if not fields or fields[0].startswith("#"):
            continue
        length, value = fields[0].split(":")
        listed.setdefault(int(length), set()).add(value)
    return listed


def named(run: str, listed: Mapping[int, set[str]]) -> bool:
    """Whether a lowercase run of letters and digits contains a listed identifier."""
    for length, digests in listed.items():
        for start in range(len(run) - length + 1):
            if digest(run[start : start + length]) in digests:
                return True
    return False


def findings(
    files: Iterable[tuple[str, str]], listed: Mapping[int, set[str]]
) -> list[str]:
    """Return each path that names a client, and `path:line` for each such line."""
    found: list[str] = []
    seen: dict[str, bool] = {}

    def names_client(line: str) -> bool:
        for match in RUN.finditer(line.lower()):
            run = match.group()
            if run not in seen:
                seen[run] = named(run, listed)
            if seen[run]:
                return True
        return False

    for path, text in files:
        if names_client(path):
            found.append(path)
        for number, line in enumerate(text.splitlines(), start=1):
            if names_client(line):
                found.append(f"{path}:{number}")
    return found


def tracked_files() -> Iterable[tuple[str, str]]:
    """Each tracked path with its text, which is empty for a file without any."""
    paths = subprocess.run(
        ["git", "ls-files", "-z"], check=True, capture_output=True, text=True
    ).stdout.split("\0")
    for path in paths:
        if not path or path == str(DENYLIST):
            continue
        text = ""
        if not Path(path).is_symlink():
            with suppress(FileNotFoundError, IsADirectoryError, UnicodeDecodeError):
                text = Path(path).read_text(encoding="utf-8")
        yield path, text


def add(identifier: str) -> None:
    value = identifier.strip().lower()
    if not RUN.fullmatch(value):
        sys.exit("An identifier is one run of letters and digits.")
    text = DENYLIST.read_text() if DENYLIST.exists() else ""
    entry = f"{len(value)}:{digest(value)}"
    if entry not in text.split():
        DENYLIST.write_text(text + entry + "\n")


def main(arguments: list[str]) -> int:
    if arguments == ["--add"]:
        add(sys.stdin.readline())
        return 0
    if arguments:
        print("usage: client_identifiers.py [--add]", file=sys.stderr)
        return 2
    listed = read_denylist(DENYLIST.read_text()) if DENYLIST.exists() else {}
    found = findings(tracked_files(), listed)
    for location in found:
        print(
            f"{location} names a client. Use a made-up value; the repository "
            "is public.",
            file=sys.stderr,
        )
    return 1 if found else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
