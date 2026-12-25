"""Hold this package's sections of the repository's ``contract.json``."""

import json
import subprocess
import sys
from pathlib import Path
from typing import cast

ROOT = Path(__file__).resolve().parents[3]


def section(name: str) -> dict[str, object]:
    text = (ROOT / "contract.json").read_text()
    return cast(dict[str, dict[str, object]], json.loads(text))[name]


def hold(**sections: object) -> None:
    """Fail unless ``contract.json`` holds ``sections``; with
    ``UPDATE_CONTRACT=1``, write them there."""
    held = subprocess.run(
        [sys.executable, str(ROOT / "scripts" / "contract.py")],
        input=json.dumps(sections),
        text=True,
        capture_output=True,
        check=False,
    )
    assert held.returncode == 0, held.stderr
