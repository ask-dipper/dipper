"""Build each Dagster instance file from ``deploy/dagster/instance.yaml``.

There is one instance per kind of warehouse (ADR 0060), and they differ only in
how many runs may open the warehouse at once. ``INSTANCES`` holds that number;
everything else is written once, in the template. Each instance also admits
one rules check beside those runs, which opens no warehouse.

``python3 scripts/dagster_instances.py`` checks the instance files and the launcher
environment list against the template; ``--write`` rewrites them.
"""

import re
import sys
from pathlib import Path
from string import Template

from generated import main

TEMPLATE = "deploy/dagster/instance.yaml"
# Instance folder: who it serves, and the runs that open the warehouse at once.
# A DuckDB target's runs share working DuckDB files, so one. DuckLake,
# MotherDuck and Snowflake take four, so loads of different sources, a build
# and a check of a draft run together (ADR 0057, ADR 0059, ADR 0096).
INSTANCES = {
    "duckdb": ("a DuckDB target", 1),
    "concurrent-writers": ("DuckLake, MotherDuck and Snowflake targets", 4),
}


def launcher_env(template: str) -> list[str]:
    """Read only the template's bare-name block list. Reject unfamiliar syntax."""
    # YAML comments need separating whitespace; a hash in a name is invalid.
    text = re.sub(r"[ \t]+#.*", "", template)
    header = re.search(
        r"^run_launcher:\n(?:  \S.*\n)*?  config:\n(?:    .*\n)*?    env_vars:\n",
        text,
        re.MULTILINE,
    )
    if not header or len(re.findall(r"""\benv_vars['"]? *:""", text)) != 1:
        raise ValueError(
            f"{TEMPLATE}: expected exactly one run_launcher.config.env_vars"
        )
    names: list[str] = []
    for line in text[header.end() :].splitlines():
        entry = line.rstrip()
        if not entry:
            continue
        if entry == "    container_kwargs:" and names:
            return names
        item = re.fullmatch(r"      - ([A-Za-z_][A-Za-z0-9_]*)", entry)
        if not item:
            break
        names.append(item[1])
    raise ValueError(f"{TEMPLATE}: expected a launcher env_vars list of bare names")


def build(root: Path) -> dict[str, str]:
    template = Template((root / TEMPLATE).read_text())
    files = {
        f"deploy/dagster/instances/{name}/dagster.yaml": template.substitute(
            target=target, warehouse_runs=warehouse_runs, runs=warehouse_runs + 1
        )
        for name, (target, warehouse_runs) in INSTANCES.items()
    }
    # Clients receive run_context.py without the Dagster template (ADR 0097).
    script = "scripts/run_context.py"
    names = [*launcher_env(template.template), "DAGSTER_CURRENT_IMAGE"]
    entries = "".join(f'    "{name}",\n' for name in names)
    files[script], count = re.subn(
        r"^LAUNCHER_ENV = \{\n[^}]*^\}",
        "LAUNCHER_ENV = {\n" + entries + "}",
        (root / script).read_text(),
        flags=re.MULTILINE,
    )
    if count != 1:
        raise ValueError(f"{script}: expected one generated LAUNCHER_ENV set")
    return files


if __name__ == "__main__":
    sys.exit(main("dagster_instances.py", build, sys.argv[1:]))
