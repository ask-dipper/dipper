"""Run dbt with the client's settings from ``client.yaml``.

dbt cannot read ``client.yaml``, so ``analytics-dbt`` is a drop-in for ``dbt``:
it loads the client configuration (``ANALYTICS_CLIENT_CONFIG``, see
``analytics_client_config``), then replaces itself with dbt, passing every
argument through, with generated variables:

- ``ANALYTICS_ENABLED_SOURCES``: the enabled client.yaml source names,
  comma-separated and sorted, possibly empty;
- ``ANALYTICS_REPORTING_TIME_ZONE``: the client's reporting time zone;
- ``DBT_TARGET``: the profile output. ``ANALYTICS_ENVIRONMENT`` ``local`` and
  ``ci`` select ``local`` (DuckDB files); ``development`` and ``production``
  select the client's ``warehouse``, whose adapter checks its settings
  (``analytics_transformations.warehouses``). That environment's credentials
  select its database.

The exit code is dbt's.

``python -m analytics_transformations.client_dbt COMMAND...`` runs another
command that renders the dbt project, such as ``sqlfluff``, the same way.
"""

import os
import sys
from collections.abc import Mapping, Sequence
from pathlib import Path
from typing import NoReturn

from analytics_client_config import ENVIRONMENTS, ConfigError, load

from analytics_transformations.warehouses import ADAPTERS

ENABLED_SOURCES = "ANALYTICS_ENABLED_SOURCES"
REPORTING_TIME_ZONE = "ANALYTICS_REPORTING_TIME_ZONE"
TARGET = "DBT_TARGET"
GENERATED = (ENABLED_SOURCES, REPORTING_TIME_ZONE, TARGET)


def dbt_env(env: Mapping[str, str]) -> dict[str, str]:
    """``env`` plus the variables generated from its client configuration.

    Raises ``ConfigError`` if the configuration does not load, if ``env``
    selects no environment or misspells a setting of the warehouse, or if
    ``env`` already sets a generated variable.
    """
    preset = [name for name in GENERATED if name in env]
    if preset:
        raise ConfigError(
            f"{', '.join(preset)} is generated from client.yaml; unset it and "
            "change client.yaml instead"
        )
    environment = env.get("ANALYTICS_ENVIRONMENT", "")
    if environment not in ENVIRONMENTS:
        raise ConfigError(
            f"ANALYTICS_ENVIRONMENT must be one of {', '.join(ENVIRONMENTS)}"
        )
    config = load(env)
    target = "local"
    if environment not in ("local", "ci"):
        target = config.warehouse
        ADAPTERS[target].check(env)
    generated = {
        ENABLED_SOURCES: ",".join(config.sources.enabled),
        REPORTING_TIME_ZONE: config.reporting_time_zone,
        TARGET: target,
    }
    return {**env, **generated}


def executable(name: str) -> str:
    """A console script installed beside this Python, such as ``dbt``."""
    return str(Path(sys.executable).with_name(name))


def exec_with_client_env(command: Sequence[str]) -> NoReturn:
    """Replace this process with ``command`` under the client settings."""
    if not command:
        raise SystemExit("Usage: python -m analytics_transformations.client_dbt CMD")
    try:
        env = dbt_env(os.environ)
    except ConfigError as error:
        print(f"analytics-dbt: {error}", file=sys.stderr)
        raise SystemExit(2) from None
    os.execvpe(command[0], list(command), env)


def main() -> NoReturn:
    """The ``analytics-dbt`` console script."""
    exec_with_client_env([executable("dbt"), *sys.argv[1:]])


if __name__ == "__main__":
    exec_with_client_env(sys.argv[1:])
