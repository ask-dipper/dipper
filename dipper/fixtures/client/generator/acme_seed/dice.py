"""Made-up choices that depend only on their keys, so a day's orders never change."""

import hashlib
from dataclasses import dataclass
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from collections.abc import Sequence


@dataclass(frozen=True)
class Dice:
    """Draws for one thing, such as one order, named by ``keys``.

    Each draw also names what it decides, so adding a draw changes no other.
    """

    keys: tuple[object, ...]

    def roll(self, what: str) -> float:
        """A number in [0, 1)."""
        text = "|".join(str(key) for key in (*self.keys, what))
        digest = hashlib.blake2b(text.encode(), digest_size=8).digest()
        return int.from_bytes(digest) / 2**64

    def chance(self, what: str, probability: float) -> bool:
        """True with the given probability."""
        return self.roll(what) < probability

    def between(self, what: str, low: float, high: float) -> float:
        """A number in [low, high)."""
        return low + (high - low) * self.roll(what)

    def pick[T](self, what: str, weighted: Sequence[tuple[T, float]]) -> T:
        """One option, chosen in proportion to its weight."""
        point = self.roll(what) * sum(weight for _, weight in weighted)
        for option, weight in weighted:
            point -= weight
            if point < 0:
                return option
        return weighted[-1][0]
