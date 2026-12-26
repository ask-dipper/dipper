"""Linear receives fixed text and opaque identifiers only, never a Dagster run."""

import logging
from collections.abc import Mapping
from dataclasses import dataclass, field
from pathlib import Path
from typing import Literal

import requests
from pydantic import BaseModel, ConfigDict, ValidationError

ENDPOINT = "https://api.linear.app/graphql"
TEAM = "query($id: String!) { team(id: $id) { id } }"
LOOKUP = """query($id: ID!) {
  issues(filter: {id: {eq: $id}}, includeArchived: true) { nodes { id team { id } } }
}"""
RECOVERY = """query($id: ID!, $comment: ID!) {
  issues(filter: {id: {eq: $id}}, includeArchived: true) {
    nodes {
      id team { id }
      comments(filter: {id: {eq: $comment}}, includeArchived: true) { nodes { id } }
    }
  }
}"""
OPEN = """mutation($input: IssueCreateInput!) {
  created: issueCreate(input: $input) { success issue { id team { id } } }
}"""
COMMENT = """mutation($input: CommentCreateInput!) {
  created: commentCreate(input: $input) {
    success comment { id issue { id team { id } } }
  }
}"""
ERROR = "Linear incident delivery was not confirmed"


@dataclass(frozen=True)
class Incident:
    kind: Literal["load", "build"]
    issue_id: str
    comment_id: str | None = None


class Identity(BaseModel):
    id: str


class Comments(BaseModel):
    nodes: list[Identity]


class Issue(Identity):
    team: Identity
    comments: Comments | None = None


class Issues(BaseModel):
    nodes: list[Issue]


class Comment(Identity):
    issue: Issue


class Created(BaseModel):
    success: bool
    issue: Issue | None = None
    comment: Comment | None = None


class Data(BaseModel):
    team: Identity | None = None
    issues: Issues | None = None
    created: Created | None = None


class Response(BaseModel):
    model_config = ConfigDict(extra="forbid")
    data: Data
    extensions: dict[str, object] | None = None


def read_key(env: Mapping[str, str]) -> str:
    path = env.get("LINEAR_API_KEY_PATH", "")
    try:
        key = Path(path).read_text().strip()
    except (OSError, UnicodeError, ValueError):
        key = ""
    if not key or not key.isascii() or not key.isprintable() or " " in key:
        raise ValueError("LINEAR_API_KEY_PATH must name a file holding one API key")
    return key


@dataclass(frozen=True)
class Linear:
    team: str
    key: str = field(repr=False)

    def request(self, query: str, variables: dict[str, str | dict[str, str]]) -> Data:
        try:
            with requests.Session() as session:
                session.trust_env = False
                response = session.post(
                    ENDPOINT,
                    headers={"Authorization": self.key},
                    json={"query": query, "variables": variables},
                    timeout=5,
                    allow_redirects=False,
                )
                if response.status_code == 200:
                    return Response.model_validate_json(
                        response.content, strict=True
                    ).data
        except (requests.RequestException, ValidationError, ValueError):
            raise RuntimeError(ERROR) from None
        raise RuntimeError(ERROR)

    def verify(self, issue: Issue | None, expected: str) -> Issue:
        if not issue or issue.id != expected or issue.team.id != self.team:
            raise RuntimeError(ERROR)
        return issue

    def unavailable(self, nodes: list[Issue], expected: str) -> bool:
        if nodes and (len(nodes) != 1 or nodes[0].id != expected):
            raise RuntimeError(ERROR)
        if nodes and nodes[0].team.id == self.team:
            return False
        # A moved or deleted issue must not send a recovery to a different
        # team or strand unrelated jobs. Never treat lost team access as removal.
        team = self.request(TEAM, {"id": self.team}).team
        if not team or team.id != self.team:
            raise RuntimeError(ERROR)
        logging.getLogger(__name__).warning(
            "Skipping recovery: issue no longer visible in the configured Linear team"
        )
        return True

    def delivered(self, incident: Incident) -> bool:
        variables: dict[str, str | dict[str, str]] = {"id": incident.issue_id}
        if incident.comment_id:
            variables["comment"] = incident.comment_id
        result = self.request(RECOVERY if incident.comment_id else LOOKUP, variables)
        if result.issues is None:
            raise RuntimeError(ERROR)
        nodes = result.issues.nodes
        if incident.comment_id and self.unavailable(nodes, incident.issue_id):
            return True
        if not nodes and not incident.comment_id:
            return False
        if len(nodes) != 1:
            raise RuntimeError(ERROR)
        issue = self.verify(nodes[0], incident.issue_id)
        if not incident.comment_id:
            return True
        if issue.comments is None:
            raise RuntimeError(ERROR)
        if not issue.comments.nodes:
            return False
        if [node.id for node in issue.comments.nodes] != [incident.comment_id]:
            raise RuntimeError(ERROR)
        return True

    def send(self, incident: Incident) -> None:
        if self.delivered(incident):
            return
        if incident.comment_id:
            payload = {
                "id": incident.comment_id,
                "issueId": incident.issue_id,
                "body": "Recovered: two consecutive successful runs.",
            }
            created = self.request(COMMENT, {"input": payload}).created
        else:
            payload = {
                "id": incident.issue_id,
                "teamId": self.team,
                "title": f"Data {incident.kind} failed twice in a row",
            }
            created = self.request(OPEN, {"input": payload}).created
        if not created or not created.success:
            raise RuntimeError(ERROR)
        if incident.comment_id:
            if not created.comment or created.comment.id != incident.comment_id:
                raise RuntimeError(ERROR)
            self.verify(created.comment.issue, incident.issue_id)
        else:
            self.verify(created.issue, incident.issue_id)
