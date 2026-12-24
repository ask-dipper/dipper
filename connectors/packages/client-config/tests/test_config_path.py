"""Where client.yaml is read from."""

from pathlib import Path

from analytics_client_config import config_path


def test_the_mounted_file_is_the_default() -> None:
    assert config_path({}) == Path("/etc/analytics/client.yaml")
