"""Load a Snowflake database, signed in with a key pair."""

from collections.abc import Mapping
from dataclasses import dataclass
from pathlib import Path

import dlt

from analytics_ingestion.kit.warehouses.environment import (
    file_path,
    identifier,
    required,
)

KEY_VARIABLE = "SNOWFLAKE_PRIVATE_KEY_PATH"


@dataclass(frozen=True)
class Snowflake:
    """A Snowflake database, reached with key-pair authentication."""

    account: str
    user: str
    role: str
    database: str
    warehouse: str
    private_key_path: Path

    def credentials(self) -> dict[str, str]:
        return {
            "host": self.account,
            "username": self.user,
            "role": self.role,
            "database": self.database,
            "warehouse": self.warehouse,
            "private_key_path": str(self.private_key_path),
        }

    def credential_files(self) -> list[tuple[str, Path]]:
        return [(KEY_VARIABLE, self.private_key_path)]

    def destination(self) -> dlt.destinations.snowflake:
        return dlt.destinations.snowflake(credentials=self.credentials())


def from_env(env: Mapping[str, str]) -> Snowflake:
    key = file_path(env, KEY_VARIABLE)
    return Snowflake(
        account=required(env, "SNOWFLAKE_ACCOUNT"),
        user=required(env, "SNOWFLAKE_USER"),
        role=required(env, "SNOWFLAKE_ROLE"),
        database=identifier(env, "SNOWFLAKE_DATABASE"),
        warehouse=required(env, "SNOWFLAKE_WAREHOUSE"),
        private_key_path=key,
    )
