"""Only fixed diagnostics and declared column names cross the parser boundary."""

from typing import LiteralString


class Invalid(ValueError):
    def __init__(self, reason: LiteralString, field: str | None = None) -> None:
        super().__init__(reason)
        self.reason = reason
        self.field = field


def reason(error: Exception | None) -> str:
    if isinstance(error, Invalid):
        return error.reason if error.field is None else f"{error.reason}: {error.field}"
    if isinstance(error, RuntimeError):
        for operation in ("object listing", "download"):
            prefix = f"GCS {operation} failed: "
            if str(error) in (prefix + "HTTP 401", prefix + "HTTP 403"):
                return "GCS access denied"
            if str(error).startswith(prefix):
                return f"GCS {operation} failed; check credentials and object integrity"
    return "Check GCS access, manifest format and Parquet integrity"
