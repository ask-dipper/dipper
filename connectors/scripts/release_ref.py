"""Find a connector release in Git, including tags made before the rename."""

import subprocess
import sys

from release import NAMES, TAG_PREFIX


def git(*args: str) -> str | None:
    """What a git command prints, or None when it fails."""
    done = subprocess.run(["git", *args], capture_output=True, text=True)
    return done.stdout.strip() if done.returncode == 0 else None


def release_tag(version: str) -> str:
    """Use the original tag for a version released under the old name."""
    tag = f"{TAG_PREFIX}{version}"
    old = f"{NAMES['PREVIOUS_TAG_PREFIX']}{version}"
    if (
        git("show-ref", "--verify", "--quiet", f"refs/tags/{tag}") is None
        and git("show-ref", "--verify", "--quiet", f"refs/tags/{old}") is not None
    ):
        return old
    return tag


def previous_tree(commit: str) -> str | None:
    """The library before the move, only in the Dipper repository layout."""
    if git("rev-parse", "--show-prefix") != "connectors/":
        return None
    return git("rev-parse", "--verify", f"{commit}:{NAMES['PREVIOUS_FOLDER']}")


def release_tree(commit: str) -> str:
    """The connector folder's tree object, never the enclosing repository."""
    tree = git("rev-parse", "--verify", f"{commit}:./") or previous_tree(commit)
    if not tree:
        raise ValueError(f"No connector library at {commit}.")
    return tree


if __name__ == "__main__":
    command, argument = sys.argv[1:]
    print({"tag": release_tag, "tree": release_tree}[command](argument))
