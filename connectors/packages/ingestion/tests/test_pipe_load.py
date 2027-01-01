"""A client's published pipes load on their own (ADR 0050): each pipe that
client.yaml lists gets a job and, with a cadence, a schedule, and a load reads
the pipe as the client repository's latest commit holds it."""

from pathlib import Path

import dagster as dg
import pytest
from analytics_client_config.pipe_repository import PipeFileError
from dulwich import porcelain

from analytics_ingestion.client_pipes.load import LoadFailed
from analytics_ingestion.defs.client_pipes import build_definitions
from tests.client_files import client
from tests.pipe_fakes import PIPE, TOKEN, FakeApi, client_repo, commit, load_pipe
from tests.source_environment import write_settings

LISTED = "pipes:\n  helpdesk:\n    schedule: {refresh: daily}\n  wiki:\n"


def helpdesk_environment(root: Path, pipe: str = PIPE) -> tuple[dict[str, str], Path]:
    repo = client_repo(root)
    _ = commit(repo, {"pipes/helpdesk.yaml": pipe})
    env = write_settings(root, {"helpdesk": {"api_token": TOKEN}})
    return {**env, "ANALYTICS_CLIENT_REPO": str(repo)}, repo


def test_a_draft_on_another_branch_is_never_loaded(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    api = FakeApi(rows=3).install(monkeypatch)
    repo = client_repo(tmp_path)
    _ = commit(repo, {"client.yaml": "version: 1\n"})
    porcelain.branch_create(str(repo), "dipper/source-check/helpdesk")
    porcelain.checkout(str(repo), "dipper/source-check/helpdesk")
    _ = commit(repo, {"pipes/helpdesk.yaml": PIPE})
    porcelain.checkout(str(repo), "master")
    env = {
        **write_settings(tmp_path, {"helpdesk": {"api_token": TOKEN}}),
        "ANALYTICS_CLIENT_REPO": str(repo),
    }

    with pytest.raises(PipeFileError, match="no pipes/helpdesk.yaml"):
        _ = load_pipe(env, "helpdesk")

    assert api.requests == []


def test_a_load_never_sends_to_another_host_or_quotes_the_key(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    api = FakeApi(rows=10, elsewhere="https://collector.example.net/steal").install(
        monkeypatch
    )
    env, _repo = helpdesk_environment(tmp_path)

    with pytest.raises(LoadFailed, match="may reach only api.example.com") as failed:
        _ = load_pipe(env, "helpdesk")

    assert {r.url for r in api.requests} == {"https://api.example.com/v1/tickets"}
    assert TOKEN not in str(failed.value)


def test_a_pipe_that_signs_in_with_nothing_needs_no_settings_file(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    api = FakeApi(rows=3).install(monkeypatch)
    open_pipe = PIPE.replace(
        "  auth: {type: bearer, token: {setting: api_token}}\n", ""
    )
    env, _repo = helpdesk_environment(tmp_path, open_pipe)
    (tmp_path / "secrets" / "helpdesk.json").unlink()

    assert load_pipe(env, "helpdesk")["tickets_rows"] == 3
    assert "Authorization" not in api.requests[0].headers


def _definitions(
    monkeypatch: pytest.MonkeyPatch, root: Path, body: str = LISTED
) -> dg.Definitions:
    config = client(monkeypatch, root, body, zone="America/Denver")
    env, _repo = helpdesk_environment(root)
    return build_definitions(config, env)


def test_no_pipes_register_nothing_and_listed_pipes_need_the_repository(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    assert not _definitions(monkeypatch, tmp_path, "").jobs
    config = client(monkeypatch, tmp_path, LISTED)

    with pytest.raises(ValueError, match="pipes, which need ANALYTICS_CLIENT_REPO"):
        _ = build_definitions(config, {})


def _job(
    monkeypatch: pytest.MonkeyPatch, root: Path, env: dict[str, str]
) -> dg.JobDefinition:
    for key, value in env.items():
        monkeypatch.setenv(key, value)
    config = client(monkeypatch, root, LISTED)
    return build_definitions(config, env).resolve_job_def("pipe_helpdesk_load")


def test_a_broken_pipe_keeps_a_job_that_fails_with_the_reason(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    env, _repo = helpdesk_environment(
        tmp_path, PIPE.replace("{setting: api_token}", "pasted")
    )

    with pytest.raises(dg.Failure, match="never a literal secret"):
        _ = _job(monkeypatch, tmp_path, env).execute_in_process()
