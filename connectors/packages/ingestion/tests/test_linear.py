"""A fake GraphQL endpoint. No sockets, proxies or credentials."""

import json
from unittest.mock import Mock

import pytest
import requests

from analytics_ingestion.linear import Incident, Linear

TEAM = "11111111-2222-4333-8444-555555555555"
DESTINATION = Linear(TEAM, "fake")
ISSUE = {"id": "opened", "team": {"id": TEAM}}
OPEN = Incident("load", "opened")
RECOVER = Incident("load", "opened", "recovered")


def response(data: object, status: int = 200) -> Mock:
    return Mock(status_code=status, content=json.dumps(data).encode())


def found(*issues: object) -> Mock:
    return response({"data": {"issues": {"nodes": issues}}})


@pytest.fixture
def post(monkeypatch: pytest.MonkeyPatch) -> Mock:
    fake = Mock()
    monkeypatch.setattr(requests.Session, "post", fake)
    return fake


def test_open_then_replay_only_looks_up_the_issue(post: Mock) -> None:
    result = response({"data": {"created": {"success": True, "issue": ISSUE}}})
    post.side_effect = [found(), result, found(ISSUE)]
    DESTINATION.send(OPEN)
    DESTINATION.send(OPEN)
    assert post.call_count == 3
    for call in post.call_args_list:
        assert call.args == ("https://api.linear.app/graphql",)
        assert call.kwargs["headers"] == {"Authorization": "fake"}
        assert call.kwargs["allow_redirects"] is False
        assert call.kwargs["timeout"] == 5
    assert post.call_args_list[1].kwargs["json"]["variables"] == {
        "input": {
            "id": "opened",
            "teamId": TEAM,
            "title": "Data load failed twice in a row",
        }
    }


def test_hidden_open_fails_closed_until_visibility_returns(post: Mock) -> None:
    post.side_effect = [
        found(),
        requests.Timeout("lost reply"),
        found(),
        response({"errors": [{"message": "mutation refused"}]}),
        found(ISSUE),
    ]
    for _ in range(2):
        with pytest.raises(RuntimeError, match="not confirmed"):
            DESTINATION.send(OPEN)
    DESTINATION.send(OPEN)
    assert post.call_count == 5
    assert post.call_args_list[1] == post.call_args_list[3]
    assert "mutation" not in post.call_args_list[-1].kwargs["json"]["query"]


def test_open_replay_after_move_checks_access_without_mutating(post: Mock) -> None:
    post.side_effect = [
        found({**ISSUE, "team": {"id": "other"}}),
        response({"data": {"team": {"id": TEAM}}}),
    ]
    DESTINATION.send(OPEN)
    assert post.call_count == 2
    assert all(
        "mutation" not in call.kwargs["json"]["query"] for call in post.call_args_list
    )


@pytest.mark.parametrize(
    "lookup",
    [
        found(),
        found({**ISSUE, "team": {"id": "other"}}),
        found({**ISSUE, "trashed": True, "comments": {"nodes": []}}),
    ],
)
def test_unavailable_issue_requires_team_access(post: Mock, lookup: Mock) -> None:
    post.side_effect = [lookup, response({"data": {"team": {"id": TEAM}}})]
    DESTINATION.send(RECOVER)
    assert post.call_count == 2
    assert all(
        "mutation" not in call.kwargs["json"]["query"] for call in post.call_args_list
    )


def test_lost_team_access_is_not_a_deleted_issue(post: Mock) -> None:
    post.side_effect = [found(), response({"data": {"team": {"id": "other"}}})]
    with pytest.raises(RuntimeError, match="not confirmed"):
        DESTINATION.send(RECOVER)


def test_comment_replay_checks_issue_and_team(post: Mock) -> None:
    comment = {"id": "recovered", "issue": ISSUE}
    post.side_effect = [
        found({**ISSUE, "comments": {"nodes": []}}),
        response({"data": {"created": {"success": True, "comment": comment}}}),
        found({**ISSUE, "comments": {"nodes": [{"id": "recovered"}]}}),
    ]
    DESTINATION.send(RECOVER)
    DESTINATION.send(RECOVER)
    assert post.call_count == 3
    assert post.call_args_list[1].kwargs["json"]["variables"] == {
        "input": {
            "id": "recovered",
            "issueId": "opened",
            "body": "Recovered: two consecutive successful runs.",
        }
    }


@pytest.mark.parametrize(
    "reply",
    [
        response("private", 302),
        response("private", 403),
        response("private", 500),
        Mock(status_code=200, content=b"private"),
        requests.Timeout("private"),
        response({"errors": ["private"], "data": {"issues": {"nodes": [ISSUE]}}}),
        found({**ISSUE, "id": "other", "comments": {"nodes": []}}),
        found({**ISSUE, "comments": {"nodes": [{"id": "other"}]}}),
    ],
)
def test_no_comment_after_failed_lookup(post: Mock, reply: object) -> None:
    post.side_effect = [reply]
    with pytest.raises(RuntimeError, match="not confirmed") as caught:
        DESTINATION.send(RECOVER)
    assert "private" not in str(caught.value)
    assert post.call_count == 1


@pytest.mark.parametrize(
    "created",
    [
        {"success": False, "issue": ISSUE},
        {"success": True},
        {"success": True, "issue": {**ISSUE, "id": "other"}},
        {"success": True, "issue": {**ISSUE, "team": {"id": "other"}}},
    ],
)
def test_require_confirmed_mutation(post: Mock, created: object) -> None:
    post.side_effect = [found(), response({"data": {"created": created}})]
    with pytest.raises(RuntimeError, match="not confirmed"):
        DESTINATION.send(OPEN)
