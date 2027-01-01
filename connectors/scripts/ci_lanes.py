"""The side-by-side jobs of CI's gate (ADR 0083).

Each lane is a job on a machine of its own, which runs
``./scripts/platform ci <command>``. ``ci_docs.py`` prints the lanes a change
needs, and the workflow's `gate` matrix runs exactly those.
"""

from typing import NamedTuple

# Packages whose tests are split between jobs, and between how many. One more
# job runs the package's other checks, and checks that the shards together
# run every test once (scripts/shard_tests.py).
SHARDS = {"ingestion": 3, "transformations": 7}


class Lane(NamedTuple):
    lane: str
    command: str


CONFIG = Lane("config", "verify --config-only")
STACK = Lane("stack", "verify --stack-only")
UPGRADE = Lane("upgrade", "upgrade")
# The checks every package lane starts with, for a change that needs no lane.
DOCS = Lane("docs", "check")


def package_lanes(package: str) -> list[Lane]:
    count = SHARDS.get(package)
    if count is None:
        return [Lane(package, f"check {package}")]
    return [
        Lane(f"{package}-static", f"check {package} --part static/{count}"),
        *(
            Lane(f"{package}-{number}", f"check {package} --part {number}/{count}")
            for number in range(1, count + 1)
        ),
    ]


def lanes(packages: list[str], *, integration: bool, upgrade: bool) -> list[Lane]:
    """The jobs for the lanes the change router selected."""
    found = [lane for package in packages for lane in package_lanes(package)]
    if integration:
        found += [CONFIG, STACK]
    if upgrade:
        found.append(UPGRADE)
    return found or [DOCS]
