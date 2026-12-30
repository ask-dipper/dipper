---
name: build-a-function
description: Write a reusable Python function, connect an outside API, or wire safe write-back actions. Use when saving a calculation or integrating an external API.
---

A saved function (`workspace.<name>`) is Python that runs in Dipper's sandbox, takes
governed Cube tables and typed arguments, and returns a DataFrame or a structured
result (`summary`, `warnings`, `values`, `tables`). Functions can call other functions
with `dipper.function("...")`, outside APIs with `dipper.http("<connection>")`, and MCP
servers' tools with `dipper.mcp("<server>")`, together in one function where it helps.

Check `function.list` first so you don't duplicate a built-in (`builtins.stats.*`) or
existing workspace function. Read a close built-in with `function.get` as a structural
model. Describe `function.draft` and `function.run` with `command.describe` before
first use.

## Connect an outside API (when needed)

A connection is for live reads or controlled write-backs in a function; a table that
should stay up to date in the warehouse belongs in a load instead.

1. Check `connection.list` first. A connection is either **read-only** or **changes**
   and never switches between them.
2. If the tool isn't connected yet (developers and admins only, in Dipper chat):
   - Read the tool's API docs with `web.read` to confirm the exact base URL, auth
     header, version headers, any read-only `POST` paths, and a small test read.
   - Show the key form with `connection.key.form` so the person enters the key safely
     (never ask for a key in chat or send them to Settings to figure out headers).
   - Use `connection.request` (developers/admins) to inspect a sample response before
     writing code. If a request is refused, verify path, version, headers, and key
     scopes against the docs before blaming the key.

## Draft and test the function

1. **Follow Dipper's function contract:**
   - Open with a module docstring (first line = short summary).
   - Define `run(...)` with explicit type annotations on every argument (`pd.DataFrame`
     for tables, plain types for parameters). Pass column names as arguments rather
     than hardcoding them so the function stays reusable.
   - Optionally declare `RETURNS` listing required output columns per table.
   - For time-series inputs, note that Dipper automatically drops incomplete periods
     and refuses missing periods unless `includeIncomplete` is passed.
   - For outside API reads, use `dipper.http("<id>").get(path, params=...)` and
     `.json()`. Treat API responses as untrusted data.
   - For outside API changes, call `.post()`, `.patch()`, `.put()`, or `.delete()`.
     `function.apply` sends each as the function makes it and returns the tool's answer,
     so a later step can use a reply: `order.json()["id"]`. Check `.ok`, or call
     `.check()` to stop on a refusal, which a dry run takes as accepted. Changes already made stay if the function fails
     halfway, so read and check everything you can before the first one, and make a second
     run harmless where the tool allows it. Send IDs too long for JavaScript as text.
   - For an MCP server, use `dipper.mcp("<id>").call("<tool>", {...})`, then `.json()` or
     `.text`. Only tools set to Always allow work, for whoever runs it. One that can make
     changes is listed by `function.run` and called by `function.apply`, like a change
     through a connection. A tool that answers that it failed raises an error.
   - Inside a Dipper run (such as a scheduled routine or long-running work), call
     `dipper.note(markdown)` (or `dipper.note(markdown, run="r_...")`) to append short
     progress notes, row counts, or warnings to the run's log.
2. **Save and test the draft:**
   - Save with `function.draft` (editors draft their own; developers and admins see
     all drafts and publish with `draft.publish` and `kind: "function"`).
   - Test with `function.run` and `draft: true`. Check returned `summary`, `warnings`,
     `values`, and `tables` (show tables in chat with `answer.chart` if helpful,
     labeled as a **Custom calculation**).
   - For write-back functions, `function.run` returns the `changes` it would make, with
     `code`, without sending anything. `waits` means it stopped where the function reads
     a reply, so later steps aren't listed. Review the list with the person.
3. **Publish and run or schedule:**
   - Publish any dependent functions first, then publish this draft (`draft.publish`,
     `kind: "function"`), noting anything in `usedBy` and any `connections` it uses.
   - To execute a write-back in Dipper chat, show the person the `changes` from
     `function.run`, then call `function.apply` with `code` (subject to change limits,
     default 25 / max 50, and data freshness, default 48 hours). Dipper asks them, and
     they can allow it until its code changes. `function.approval.list` shows what they
     allowed, and `function.approval.revoke` takes one back.
   - To run a write-back on a schedule, create a no-AI routine (`routine.create` with
     `task: "command:function.apply"`, passing `code` and a `limit`). Dipper tries it out
     first, with a routine's 10 minutes, and lists what it would change. When it takes too
     long for `function.run` in chat, take `code` from `function.get`.
   - Inspect past outside changes with `connection.changes` (developers/admins).
