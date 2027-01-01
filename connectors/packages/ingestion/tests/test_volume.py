"""The opt-in rehearsal at fixture size, including the equality oracle."""

import pytest

from tests.volume import compare


def test_a_missing_child_or_changed_amount_invalidates_the_run() -> None:
    expected = [("a", 1225), ("a", 1225), ("b", 875)]
    for wrong in (expected[1:], [*expected[:2], ("b", 874)]):
        with pytest.raises(AssertionError):
            compare(wrong, expected)
        with pytest.raises(AssertionError):
            compare(expected, wrong)
