"""A pipe's requests only read (ADR 0108)."""

import json

import pytest
from requests import Request

from analytics_ingestion.client_pipes.hosts import ChangeRefused, bound_session
from analytics_ingestion.client_pipes.pipe import parse_pipe
from analytics_ingestion.client_pipes.reads import change_problem, read_addresses
from tests.pipe_fakes import PIPE

BASE = "https://api.example.com/v1/"
HOSTS = frozenset({"api.example.com", "login.example.com"})
READS = read_addresses(["/search/", "https://login.example.com/token"], BASE, HOSTS)


def problem(asked: Request) -> str | None:
    return change_problem(asked.prepare(), READS)


@pytest.mark.parametrize("method", ["PUT", "PATCH", "DELETE", "MERGE"])
def test_another_method_is_refused(method: str) -> None:
    assert f"can't send {method}" in str(problem(Request(method, BASE + "search")))


@pytest.mark.parametrize(
    "path", ["tickets", "search/1", "search/../tickets", "Search", ""]
)
def test_a_post_elsewhere_is_refused(path: str) -> None:
    assert "can't POST to" in str(problem(Request("POST", BASE + path)))


def test_a_change_hidden_in_a_read_is_refused() -> None:
    search = BASE + "search"
    header = {"X-HTTP-Method-Override": "DELETE"}
    assert "in a header" in str(
        problem(Request("GET", BASE + "tickets", headers=header))
    )
    assert "in its parameters" in str(
        problem(Request("GET", BASE + "tickets?_method=put"))
    )
    assert "in its body" in str(
        problem(Request("POST", search, data={"_method": "PATCH"}))
    )
    listed = [{"id": "1"}, {"method": "delete"}]
    assert "in its body" in str(problem(Request("POST", search, json=listed)))
    mutation = {"query": "mutation { orderCancel(id: 1) { id } }"}
    assert "GraphQL mutation" in str(problem(Request("POST", search, json=mutation)))
    padded = {"X-HTTP-Method-Override": "DELETE "}
    assert "in a header" in str(
        problem(Request("GET", BASE + "tickets", headers=padded))
    )
    for marked in ('\ufeff{"_method": "delete"}', b'\xef\xbb\xbf{"_method": "delete"}'):
        assert "in its body" in str(problem(Request("POST", search, data=marked)))
    twice = "_method=DELETE&_method=GET"
    assert "in its body" in str(problem(Request("POST", search, data=twice)))


def test_a_mutation_is_refused_wherever_graphql_reads_its_query() -> None:
    """A server may take the query from the address, or as the whole body."""
    search, mutation = BASE + "search", "mutation Cancel($id: ID) { cancel(id: $id) }"
    asked = [
        Request("POST", search, params={"query": mutation}),
        Request("GET", BASE + "tickets", params={"query": mutation}),
        Request(
            "POST",
            search,
            data=mutation,
            headers={"Content-Type": "application/graphql"},
        ),
    ]
    assert ["GraphQL mutation" in str(problem(each)) for each in asked] == [True] * 3
    # A search for the word is not one.
    assert problem(Request("GET", search, params={"query": "mutation"})) is None


def test_a_body_in_parts_is_refused_as_unreadable() -> None:
    parts = Request("POST", BASE + "search", files={"_method": (None, "DELETE")})
    assert "can't be checked" in str(problem(parts))


def test_a_resource_the_settings_describe_only_reads_too() -> None:
    pipe = parse_pipe(
        "helpdesk", PIPE.replace("resources:", "reads: [find]\nresources:")
    )
    session = bound_session(pipe.hosts, pipe.reads)

    with pytest.raises(ChangeRefused, match="can't POST to"):
        _ = session.post(BASE + "tickets", data=json.dumps({"status": "closed"}))

    assert pipe.reads == {BASE + "find"}
    assert "reads" not in pipe.settings
