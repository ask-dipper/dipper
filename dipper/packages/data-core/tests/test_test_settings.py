"""The settings in dipper/'s conftest.py and pyproject.toml apply to every test."""

import socket
import time

import pytest


def test_connections_to_other_machines_fail() -> None:
    # pytest-socket warns, then raises. Warnings are errors here, so either one stops the call.
    with pytest.raises((RuntimeError, UserWarning), match="tried to use socket"):
        socket.create_connection(("93.184.215.14", 443), timeout=1)


def test_time_zone_has_daylight_saving_time() -> None:
    assert time.tzname == ("EST", "EDT")
