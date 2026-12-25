"""The host names a pipe, or an operator's approval of one, may list."""

import re
from typing import cast

HOST = re.compile(r"(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}")
MAX_HOSTS = 10


def host_names(value: object) -> frozenset[str]:
    """``value`` as exact DNS names, or a ``ValueError`` that never quotes it."""
    hosts = cast(list[object], value) if isinstance(value, list) else []
    if not 1 <= len(hosts) <= MAX_HOSTS:
        raise ValueError(f"hosts must list 1 to {MAX_HOSTS} hosts")
    for host in hosts:
        if not isinstance(host, str) or not HOST.fullmatch(host):
            raise ValueError(
                "Each host must be a lowercase DNS name, such as api.example.com"
            )
    return frozenset(cast(list[str], hosts))
