"""Check the SELECT as dlt extracts it, before it can publish a package."""

from collections.abc import Iterator, Sized
from typing import override

from dlt.sources.sql_database import TableLoader
from sqlalchemy import CursorResult


def checking_loader(sizes: dict[str, int]) -> type[TableLoader]:
    """Only the guarded tables of this read. Record a size only at EOF."""

    class Checked(TableLoader):
        @override
        def _convert_result(
            self,
            result: CursorResult[tuple[object, ...]],
            backend_kwargs: dict[str, object],
        ) -> Iterator[object]:
            name = self.table.name
            chunks: Iterator[Sized] = super()._convert_result(result, backend_kwargs)
            if name not in sizes:
                yield from chunks
                return
            # BigQuery DB-API sets SELECT rowcount from this job's RowIterator
            # total_rows (zero also means unknown). Read before cursor close.
            expected = result.cursor.rowcount if result.cursor is not None else None
            if type(expected) is not int or expected <= 0:
                raise ValueError(f"{name}: snapshot size must be known and positive")
            seen = 0
            for chunk in chunks:
                seen += len(chunk)
                yield chunk
            if seen != expected:
                raise ValueError(
                    f"{name}: snapshot size expected {expected}, read {seen}"
                )
            sizes[name] = expected

    return Checked
