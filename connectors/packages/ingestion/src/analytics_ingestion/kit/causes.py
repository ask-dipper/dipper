"""Find what was first raised inside dlt's errors, which wrap one in another."""

from collections.abc import Iterator


def causes(error: BaseException) -> Iterator[BaseException]:
    """``error``, then what each was raised from or while handling, once each."""
    seen: set[int] = set()
    found: BaseException | None = error
    while found is not None and id(found) not in seen:
        seen.add(id(found))
        yield found
        found = found.__cause__ or found.__context__


def cause_of[E: BaseException](error: BaseException, kind: type[E]) -> E | None:
    """The first ``kind`` in ``error``'s chain, or None."""
    return next((found for found in causes(error) if isinstance(found, kind)), None)
