"""Split a package's test files between CI's test jobs (ADR 0083).

Runs in the package's folder, inside its check image:

    shard_tests.py files K/N   the files of shard K of N, longest first
    shard_tests.py verify N    fail unless the N shards collect every test once
    shard_tests.py weigh LOG   new tests/shard-seconds.json from a job's log

A file's tests stay in one shard, so module fixtures still build once.
`tests/shard-seconds.json` gives the files that take long on CI's runner; it
only balances the shards, so an old number costs time, never a test.
"""

import json
import re
import subprocess
import sys
from collections import Counter
from collections.abc import Mapping
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import cast

SECONDS = Path("tests/shard-seconds.json")
# A file without a number of its own.
DEFAULT_SECONDS = 2
# pytest's exit code when it collects no test, or deselects every one.
NO_TESTS = 5
DURATION = re.compile(r"([\d.]+)s (?:setup|call|teardown) +(tests/[^:\s]+\.py)::")


def test_files(root: Path) -> list[str]:
    """Every file pytest collects from ``tests`` by default."""
    found = {*root.glob("tests/**/test_*.py"), *root.glob("tests/**/*_test.py")}
    return sorted(path.relative_to(root).as_posix() for path in found)


def read_seconds(root: Path) -> dict[str, float]:
    return cast(dict[str, float], json.loads((root / SECONDS).read_text()))


def split(
    files: list[str], seconds: Mapping[str, float], count: int
) -> list[list[str]]:
    """The files of each shard. The longest file goes first, each to the shard
    with the least to do."""

    def weight(file: str) -> float:
        return seconds.get(file, DEFAULT_SECONDS)

    shards: list[list[str]] = [[] for _ in range(count)]
    totals = [0.0] * count
    for file in sorted(files, key=lambda file: (-weight(file), file)):
        least = totals.index(min(totals))
        shards[least].append(file)
        totals[least] += weight(file)
    return shards


def shard(root: Path, part: str) -> list[str]:
    """The files of ``part``, written K/N."""
    if not re.fullmatch(r"[1-9]\d*/[1-9]\d*", part):
        raise ValueError(f"A shard is K/N, such as 1/2, not {part!r}")
    number, count = map(int, part.split("/"))
    if number > count:
        raise ValueError(f"There is no shard {part}")
    return split(test_files(root), read_seconds(root), count)[number - 1]


def collected(files: list[str]) -> Counter[str]:
    """The tests pytest would run from ``files``, or from its ``testpaths``
    without any, after the change's dbt selection."""
    result = subprocess.run(
        ["pytest", "--collect-only", "-q", "-n0", *files],
        capture_output=True,
        text=True,
        check=False,
    )
    if result.returncode not in {0, NO_TESTS}:
        raise ValueError(f"pytest can't collect:\n{result.stdout}{result.stderr}")
    lines = result.stdout.splitlines()
    return Counter(line for line in lines if re.match(r"tests/\S+\.py::", line))


def differences(whole: Counter[str], shards: list[Counter[str]]) -> list[str]:
    """How the shards' tests differ from the whole suite's."""
    together = sum(shards, Counter[str]())
    return [f"No shard runs {test}" for test in whole - together] + [
        f"The shards run {test} too often" for test in together - whole
    ]


def verify(root: Path, count: int) -> list[str]:
    # Choosing the changed dbt tests parses the project, so collect side by side.
    with ThreadPoolExecutor() as pool:
        whole, *parts = pool.map(collected, [[], *split_all(root, count)])
    sizes = ", ".join(str(part.total()) for part in parts)
    print(f"{whole.total()} tests in {count} shards: {sizes}")
    return differences(whole, parts)


def split_all(root: Path, count: int) -> list[list[str]]:
    shards = split(test_files(root), read_seconds(root), count)
    if not all(shards):
        raise ValueError(f"{count} shards leave one without files")
    return shards


def weigh(log: str) -> dict[str, int]:
    """Seconds of each file that takes longer than the default, from the
    durations pytest printed."""
    totals: Counter[str] = Counter()
    for seconds, file in cast(list[tuple[str, str]], DURATION.findall(log)):
        totals[file] += round(float(seconds) * 100)
    return {
        file: round(total / 100)
        for file, total in sorted(totals.items())
        if total > DEFAULT_SECONDS * 100
    }


def main(arguments: list[str]) -> int:
    root = Path.cwd()
    match arguments:
        case ["files", part]:
            print("\n".join(shard(root, part)))
        case ["verify", count]:
            problems = verify(root, int(count))
            print("\n".join(problems), file=sys.stderr)
            return 1 if problems else 0
        case ["weigh", log]:
            print(json.dumps(weigh(Path(log).read_text()), indent=2))
        case _:
            print(__doc__, file=sys.stderr)
            return 2
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
