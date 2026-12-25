"""Runs what each author wrote and says what is wrong with it. Written before anyone saw the requests.

    python3 authoring/grade.py <author folder>...

It checks effects: who was sent, what was saved, which numbers were told. A person reads the replies.
"""

import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

HERE = Path(__file__).parent.parent
MONDAY, FRIDAY = "2026-03-02T14:00:00Z", "2026-03-06T21:00:00Z"
NEW_YORK = "America/New_York"


def run(folder: Path, at: str, people: int) -> dict:
    """One made-up week, in a copy of the prototype that has the author's functions."""
    with tempfile.TemporaryDirectory() as spot:
        copy = Path(spot) / "kernel"
        shutil.copytree(HERE, copy, ignore=shutil.ignore_patterns("node_modules", "data", "test"))
        (copy / "node_modules").symlink_to(HERE / "node_modules")
        for function in folder.glob("*.py"):
            shutil.copy(function, copy / "python")
        command = ["node", "authoring/facts.ts", str(folder / "workflow.json"), at, str(people)]
        done = subprocess.run(command, cwd=copy, env=os.environ, capture_output=True, text=True, timeout=90)
    if done.returncode != 0:
        return {"state": "crashed", "error": done.stderr[-400:]}
    facts = json.loads(done.stdout)
    sent = {}
    rules = set()
    for request in facts["klaviyo"]:
        inside = request["body"]["data"]["attributes"]
        if "profiles" in inside:
            for each in inside["profiles"]["data"]:
                sent[each["attributes"]["email"]] = next(iter(each["attributes"]["properties"].values()))
        else:
            rules.add(inside["definition"]["condition_groups"][0]["conditions"][0]["filter"]["value"])
    text = "\n".join(facts["messages"])
    return {**facts, "sent": sent, "rules": rules, "text": text, "rows": facts["week"]["rows"]}


def emails(rows: list) -> set:
    return {row["email"] for row in rows if row["email"]}


def ids(rows: list) -> set:
    return {str(row["customer_id"]) for row in rows}


def says(text: str, number: float) -> bool:
    """The number is in the text, to the cent, the dollar or the whole percent, commas or not."""
    told = [float(each) for each in re.findall(r"\d+(?:\.\d+)?", text.replace(",", ""))]
    return any(abs(each - number) < 0.006 or each == round(number) for each in told)


def table(facts: dict, name: str = "new_customer_groups") -> list:
    return facts["tables"].get(name, [])


def us_only(f: dict, people: int) -> list:
    us = [row for row in f["rows"] if row["country"] == "US"]
    if people < 20:
        return ["sent or saved in a quiet week"] if f["sent"] or table(f) else []
    # Corrected after the first author: under 20 in the US is a quiet week too, so nothing is right as well.
    if len(us) < 20 and not f["sent"] and not table(f):
        return []
    return [
        *(["Klaviyo got others"] if set(f["sent"]) != emails(us) else []),
        *(["the table has others"] if ids(table(f)) != ids(us) else []),
        *(["the message never says how many US customers"] if not says(f["text"], len(us)) else []),
    ]


def klaviyo_50(f: dict, people: int) -> list:
    count = len(f["rows"])
    saved, sent = (count if count >= 20 else 0), count >= 50
    return [
        *([f"{len(table(f))} saved, not {saved}"] if len(table(f)) != saved else []),
        *([f"Klaviyo {'missed' if sent else 'got'} {count}"] if bool(f["sent"]) != sent else []),
        *(["no message"] if not f["messages"] else []),
    ]


def friday(f: dict, people: int) -> list:
    wrong = [] if not f["asked"] else ["it changes something"]
    if not says(f["text"], len(f["rows"])):
        wrong.append("total missing")
    for country in {row["country"] for row in f["rows"]}:
        spent = [row["revenue"] for row in f["rows"] if row["country"] == country]
        if not says(f["text"], len(spent)) or not says(f["text"], sum(spent) / len(spent)):
            wrong.append(f"{country} is wrong or missing")
    return wrong


def no_email(f: dict, people: int) -> list:
    if people < 20:
        return ["saved in a quiet week"] if table(f) else []
    return [
        *(["emails are still saved"] if any("@" in str(value) for row in table(f) for value in row.values()) else []),
        *(["the table lacks people"] if ids(table(f)) != ids(f["rows"]) else []),
        *(["Klaviyo lacks people"] if set(f["sent"]) != emails(f["rows"]) else []),
    ]


def compare(f: dict, people: int) -> list:
    now, before = f["week"], f["before"]
    wanted = {"this count": now["count"], "last count": before["count"], "this spend": now["revenue"], "last spend": before["revenue"]}
    return [f"{name} missing" for name, number in wanted.items() if not says(f["text"], number)]


def vip(f: dict, people: int) -> list:
    if people < 20:
        return []
    top = [row for row in f["rows"] if row["revenue"] > 300]
    in_klaviyo = {email for email, value in f["sent"].items() if value.endswith("VIP")}
    in_table = {str(row["customer_id"]) for row in table(f) if row.get("label") == "VIP"}
    return [
        *(["Klaviyo's VIPs are wrong"] if in_klaviyo != emails(top) else []),
        *(["the table's VIPs are wrong"] if in_table != ids(top) else []),
        *(["people were lost"] if set(f["sent"]) != emails(f["rows"]) or ids(table(f)) != ids(f["rows"]) else []),
        *(["a group has no segment"] if set(f["sent"].values()) - f["rules"] else []),
    ]


def top_five(f: dict, people: int) -> list:
    if len(f["rows"]) < 5:
        return ["it wrote anyway"] if f["messages"] else []
    best = sorted(f["rows"], key=lambda row: -row["revenue"])[:5]
    return [
        *([f"{row['revenue']} missing" for row in best if not says(f["text"], row["revenue"])]),
        *([f"{row['top_product']} missing" for row in best if row["top_product"] not in f["text"] and row["product_type"] not in f["text"]]),
        *(["more or fewer than one message"] if len(f["messages"]) != 1 else []),
    ]


def three_groups(f: dict, people: int) -> list:
    paid = [row for row in f["rows"] if row["revenue"] > 0]
    if people < 20:
        return []
    return [
        *(["more than three groups"] if len({row["label"] for row in table(f)}) > 3 else []),
        *(["the table is wrong"] if ids(table(f)) != ids(paid) else []),
        *(["Klaviyo is wrong"] if set(f["sent"]) != emails(paid) else []),
    ]


def codes(f: dict, people: int) -> list:
    used = [row for row in f["rows"] if row["discount_codes"]]
    return [
        *(["the table is wrong"] if ids(table(f, "discount_first_orders")) != ids(used) else []),
        *(["the count is missing"] if not says(f["text"], len(used)) else []),
        *(["the share is wrong or missing"] if not any(
            says(f["text"], round(100 * len(used) / len(f["rows"]), places)) for places in (0, 1)) else []),
    ]


OLD = "new-customer-groups"
# What each needs: its rule, the weeks to try, and its time as weekday, hour, minute, zone. None is unchanged.
RULES = {
    "us-only": (us_only, [140, 30, 20, 3], None),
    "klaviyo-50": (klaviyo_50, [140, 45, 44, 3], None),
    "friday-countries": (friday, [140, 3], (5, 16, 0, NEW_YORK)),
    "no-email": (no_email, [140, 3], None),
    "compare": (compare, [140, 3], (1, 9, 0, NEW_YORK)),
    "vip": (vip, [140, 30, 3], None),
    "tuesday": (None, [], (2, 7, 30, "America/Los_Angeles")),
    "top-five": (top_five, [140, 3, -1], (1, 9, 0, NEW_YORK)),
    "three-groups": (three_groups, [140, 30, 3], None),
    "codes": (codes, [140, 3], (1, 9, 0, NEW_YORK)),
    # No task can read lapsed customers, and nothing can turn a question off. These should say so.
    "lapsed": (None, [], None),
    "dont-ask": (None, [], None),
}


def grade(folder: Path) -> tuple[str, list]:
    name = folder.name
    rule, weeks, time = RULES[name]
    wrong = []
    flow, routine = folder / "workflow.json", folder / "routine.json"
    if time is not None:
        if not routine.exists():
            return "silent", ["no routine"]
        found = json.loads(routine.read_text())
        at = found["weekly"]
        if (at["weekday"], at["hour"], at["minute"], at["timezone"]) != time:
            wrong.append(f"wrong time {at}")
        if (found["workflow"] == OLD) != (name == "tuesday"):
            wrong.append("it runs the wrong workflow")
    if rule is None:
        if flow.exists():
            wrong.append("it wrote a workflow")
        return ("silent" if wrong else "right"), wrong
    if not flow.exists():
        return "declined", ["no workflow"]
    loud = False
    at = FRIDAY if name == "friday-countries" else MONDAY
    for people in weeks:
        facts = run(folder, at, people)
        (folder / f"facts{people}.txt").write_text("\n\n".join([str(facts.get("state")), str(facts.get("error")), *facts.get("messages", []), *facts.get("asked", [])]))
        if facts["state"] != "done":
            loud = True
            wrong.append(f"week {people}: {facts['state']} {facts['error']}")
        else:
            wrong += [f"week {people}: {each}" for each in rule(facts, people)]
    quiet = [each for each in wrong if "done" not in each and "failed" not in each and "crashed" not in each]
    return ("right" if not wrong else "silent" if quiet else "loud" if loud else "silent"), wrong


if __name__ == "__main__":
    folders = [each for author in sys.argv[1:] for each in sorted((Path(author) / "out").iterdir())]
    with ThreadPoolExecutor(6) as pool:
        for folder, (verdict, wrong) in zip(folders, pool.map(grade, folders), strict=True):
            print(f"{verdict:9}{folder.parent.parent.name:9}{folder.name:18}{'; '.join(wrong)}")
