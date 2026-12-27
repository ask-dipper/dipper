"""The published contract stays readable without expanding repeated schemas."""

import json
import unittest
from typing import cast

from contract import render


class ContractTextTests(unittest.TestCase):
    def test_only_the_repeated_schema_is_folded(self) -> None:
        calendar = {"properties": {"label": {"description": 'First "shift"\n  end'}}}
        blocks = {
            f"sources.{lane}": {
                "$defs": {"calendar": calendar},
                "properties": {
                    "schedule": {
                        "properties": {
                            "refresh": {"enum": [lane]},
                            "calendar": {"$ref": "#/$defs/calendar"},
                        },
                    },
                    "history_start": {"type": "string"},
                },
            }
            for lane in ("daily", "weekly")
        }
        value: dict[str, object] = {
            "client_yaml": {"calendar": calendar, "blocks": blocks}
        }
        text = render(value)
        parsed = cast(dict[str, object], json.loads(text))
        self.assertEqual(parsed, value)
        self.assertEqual(text, render(parsed))
        for key in ("schedule", "$defs"):
            lines = [line for line in text.splitlines() if f'"{key}":' in line]
            self.assertEqual(len(lines), 2)
            for line in lines:
                self.assertTrue(line.rstrip(",").endswith("}"), line)
        self.assertIn('"history_start": {\n', text)
        self.assertIn('"calendar": {\n', text)
