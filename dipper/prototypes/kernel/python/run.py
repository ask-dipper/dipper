"""Runs one saved function: a JSON request on standard input, a JSON answer on standard output."""

import importlib.util
import json
import sys
from pathlib import Path

import pandas as pd

from dipper_data_core.functions.support import InputProblemError

request = json.load(sys.stdin)
path = Path(__file__).parent / f"{request['name']}.py"
spec = importlib.util.spec_from_file_location("saved", path)
saved = importlib.util.module_from_spec(spec)
spec.loader.exec_module(saved)


def plain(value: object) -> object:
    if isinstance(value, pd.DataFrame):
        return json.loads(value.to_json(orient="records"))
    return value


try:
    result = saved.run(pd.DataFrame(request["rows"]), **request["params"])
    answer = {"result": {key: plain(each) for key, each in result.items()}}
except InputProblemError as problem:
    answer = {"problem": str(problem)}
json.dump(answer, sys.stdout, allow_nan=False)
