"""Ruff suppressions must name their rules and explain why they apply."""

import unittest

from check_suppressions import count_python, problems


class SuppressionsTest(unittest.TestCase):
    def test_ruff_directives_count_even_with_a_reason(self) -> None:
        for source in (
            "import os  # NOQA: F401",
            "import os  #nOqA:F401",
            "#ruff:noqa:F401",
            "# ruff : NoQa : F401",
            "# flake8: NoQa: F401",
            "import os  # ruff: ignore[F401]",
            "#ruff:disable[F401, E501]",
            "#ruff:ignore [F401]",
        ):
            with self.subTest(source=source):
                self.assertEqual(count_python(source), 1)
                self.assertIn("needs a reason", " ".join(problems("a.py", source)))
                explained = source + "  # required for registration"
                self.assertEqual(problems("a.py", explained), [])
                self.assertEqual(count_python(explained), 1)

    def test_blanket_directives_fail_even_with_a_reason(self) -> None:
        for source in ("import os  #NOQA", "#ruff: noqa", "# flake8:NoQa"):
            with self.subTest(source=source):
                explained = source + "  # required for registration"
                self.assertIn(
                    "must name the rule", " ".join(problems("a.py", explained))
                )
                self.assertEqual(count_python(explained), 1)

    def test_a_list_of_rules_is_not_a_reason(self) -> None:
        source = "import os  # noqa: F401 E501 F821"
        self.assertIn("needs a reason", " ".join(problems("a.py", source)))

    def test_type_and_ruff_comments_report_their_own_lines(self) -> None:
        source = (
            "x = f()  # pyright: ignore[reportAny]  # untyped SDK method\n"
            "import os  #ruff:ignore[F401]\n"
            "y = g()  # type: ignore [assignment]  # untyped SDK method\n"
        )
        self.assertEqual(count_python(source), 3)
        self.assertEqual(
            problems("a.py", source),
            [
                "a.py:2: `#ruff:ignore[F401]` needs a reason after it",
                "a.py:3: `# type: ignore` must name the rule in brackets",
            ],
        )

    def test_quoted_directives_are_neither_counted_nor_checked(self) -> None:
        source = 'examples = ["# ruff: noqa", "#NOQA:F401", "#ruff:ignore[F401]"]'
        self.assertEqual(problems("a.py", source), [])
        self.assertEqual(count_python(source), 0)

    def test_formatter_aliases_count_once_and_enabling_is_free(self) -> None:
        for directive in (
            "# fmt: off",
            "# fmt:skip",
            "# yapf:disable",
            "# yapf: disable",
        ):
            with self.subTest(directive=directive):
                source = f"{directive}\nx=  1\n# fmt: on\n# yapf: enable\n"
                self.assertEqual(count_python(source), 1)
        self.assertEqual(count_python('text = "# yapf: disable"'), 0)

    def test_stacked_pragmas_cannot_explain_each_other(self) -> None:
        for other in (
            "# fmt: skip",
            "# noqa: E501",
            "# pyright: ignore[reportUnusedImport]",
        ):
            with self.subTest(other=other):
                source = f"import os  # ruff: ignore[F401]  {other}"
                self.assertEqual(count_python(source), 2)
                self.assertIn(
                    "`# ruff: ignore[F401]` needs a reason",
                    " ".join(problems("a.py", source)),
                )
                explained = source + "  # needed for registration"
                self.assertEqual(problems("a.py", explained), [])
                self.assertEqual(count_python(explained), 2)
