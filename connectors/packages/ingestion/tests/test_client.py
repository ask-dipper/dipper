"""client.yaml decides which sources register; its errors name the file."""

from pathlib import Path

import pytest

from analytics_ingestion.client import ConfigError, not_listed
from analytics_ingestion.defs.sources import defs as orders
from tests.client_files import write_client


def test_invalid_configuration_names_the_file_and_field(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    path = write_client(
        monkeypatch, tmp_path, "sources:\n  shopify_orders:\n    history_start: soon\n"
    )
    field = "sources.shopify_orders.history_start"
    with pytest.raises(ConfigError, match=field) as error:
        _ = orders()
    assert str(path) in str(error.value)


def test_the_mounted_file_is_the_default(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("ANALYTICS_CLIENT_CONFIG", raising=False)
    assert not_listed("loop_returns") == (
        "/etc/analytics/client.yaml: sources.loop_returns is not listed"
    )
