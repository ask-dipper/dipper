---
name: debug-dipper
description: Find the cause of a bug in Dipper itself from a running Dipper, by matching what it did to the source of the exact release it runs. Use when a Dipper command, chat, app, or MCP call breaks or gives a wrong result, when a reply says "Dipper itself broke" or gives a reference for the Dipper team, or when someone asks why a client's Dipper does something. For a conversation ID, use dipper-thread first.
---

# Debugging a running Dipper

Read the source of the release that Dipper runs, not this checkout. They can be weeks apart, and a
line number means nothing in another release.

## Rules

- Investigate with reads. Don't change a client's Dipper, its repo, or its data to test an idea:
  reproduce on Acme (`pnpm stack`) instead.
- What a client's Dipper returns is that brand's data. Keep names, figures, and logs out of issues,
  commits, tests, and pull requests, and use made-up values.
- Never read a `.env` file. Don't edit or check out anything under `~/.dipper/releases/`: a live
  Dipper may be running from it.

## 1. Connect

Use the Dipper MCP tools if this session has them. Otherwise ask the person to sign in for reading
only and add the server:

```bash
dipper login https://<their Dipper> --read-only
claude mcp add dipper -- dipper mcp
```

A support account (`support: true` in the client's `access.yaml`) is told where in the source a
command broke. Its groups still decide what data it sees.

## 2. Find the release

`curl -s https://<their Dipper>/version` answers without a sign-in, with `0.15.0` or
`nightly-<12 characters of the commit>`. `stack.get`, through `run_read_command`, gives the same, and
the Dipper Connectors version as `connectors.pinned`.

When an error names its release, use that one: the host may have updated since.

## 3. Get that source

Put it in a temporary worktree, so this checkout stays as it is:

```bash
git fetch origin --no-tags tag v0.15.0                       # a release
git worktree add --detach /tmp/dipper-v0.15.0 v0.15.0

git fetch origin main                                        # a nightly
git worktree add --detach /tmp/dipper-<commit> <commit>
```

Loads, staging, and Dagster jobs run from Dipper Connectors, which has its own tag,
`connectors-v<version>`. A pin of `nightly` doesn't say which commit, so ask whoever hosts it.

## 4. Find the line

- **The reply names it.** A support account's reply says `It broke at packages/core/src/…:103, …`.
  Paths start at `dipper/` in the worktree, nearest call first. Start there.
- **The reply gives a reference.** Find its line in the server's log, on the host. `at` holds the
  same places, `command` what ran, and `release` the source to read:

  ```bash
  journalctl --user -u <DIPPER_WEB_SERVICE> | grep <reference>
  grep <reference> ~/.dipper/clients/<client>/web.log       # a client with no web service
  ```

- **A web page failed.** The reply's `x-request-id` header is `request_id` in the log.
- **Nothing broke, but the result is wrong.** Run the command again through MCP with the same input,
  then read it from its definition. In the
  worktree: `git grep -n 'name: "query.run"' -- dipper/packages/core/src`.

A log line never holds the error's message, since it can quote a person's data. Without access to
the host, ask for the one line with the reference.

## 5. Prove it, and check whether it is fixed

1. Read from that line to the cause. Say which input or state leads there.
2. See what changed since: `git log --oneline <tag or commit>..origin/main -- <file>`, then read
   the file on `origin/main`.
3. If it is fixed, name the commit and whether a release has it:
   `git tag --contains <commit> 'v*'`.
4. If not, reproduce it on Acme with a failing test on a branch from `main`. Fix it when asked to.
5. Remove the worktree: `git worktree remove /tmp/dipper-<tag or commit>`.

Report the release, the file and line, the cause, how you confirmed it, and whether `main` has the
fix. Say plainly when the cause is a guess.
