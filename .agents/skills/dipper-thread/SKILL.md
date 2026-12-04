---
name: dipper-thread
description: Read a Dipper chat conversation by its ID, such as "read thread 865", "thread 865", "conversation 865", or a bare number pasted after Dipper chat text, from a stack on this machine or on another machine over ssh. Use when someone hands you a Dipper thread or conversation ID, pastes a reply from Dipper's chat agent, or asks what happened in a chat, why the agent answered as it did, which tools it ran, or where a run failed. Use it before searching the code or the disk for chat storage.
---

# Reading a Dipper thread

A thread is one chat conversation in Dipper's in-app agent. Its ID is a whole number, the one
**Copy conversation ID** in the chat's Recent menu gives. Each stack keeps its threads in one
SQLite file, `<data dir>/agent/pi.sqlite`, and IDs repeat across stacks, so a thread is an ID
plus the stack that holds it.

## Privacy first

A thread holds a brand's words and figures. Read one only when someone handed you its ID to look
into a problem ([reading conversations](../../../concept/measurement.md#reading-conversations)).
Don't copy its contents into commits, issues, test fixtures, or pull requests. Describe what went
wrong in your own words, and use made-up values in any test you write from it.

## Reading one

Run from the Dipper repo root: `cd dipper` from the workspace that holds `dipper/` and
`pipelines/`. Don't search the disk for `pi.sqlite` or read the agent's storage code; the reader
finds the stack. The reader only reads, and it works while the stack's server runs. Don't pass
`pnpm -s`: pnpm 12 refuses it. pnpm prints its `$ node …` line to stderr, so stdout holds only
the thread.

```bash
pnpm thread 865                          # finds the stack on this machine that has it
pnpm thread 865 --client acme   # a stack in ~/.dipper/clients/<name>, or acme
pnpm thread 865 --data-dir /path/to/data # any data folder (the stack's DIPPER_DATA_DIR)
pnpm thread 865 --full                   # tool text and the system prompt uncut
```

Without `--client` or `--data-dir`, it looks in `~/.dipper/acme` and every
`~/.dipper/clients/*`. When more than one stack has the ID, it lists them; ask the user which
client they meant rather than guessing.

A long thread prints hundreds of kilobytes. Write it to a file, then search and read it in parts:

```bash
pnpm thread 865 > /tmp/thread-865.txt
rg -n '^#[0-9]+ .*(failed|error|aborted)|^  ! ' /tmp/thread-865.txt
```

When the person is upset or asks about the agent's last answer, start from the end. List what
the person typed, then read the last few turns in full:

```bash
rg -n '^#[0-9]+ \S+ person' /tmp/thread-865.txt   # each message, with its line number
sed -n '<line of the turn to start from>,$p' /tmp/thread-865.txt
```

Then find the cause in Dipper's commands, guidance, or skills, and tell the user what Dipper
would need so the person can do it in chat.

## Reading one on another machine

```bash
pnpm thread 865 --ssh <host> --data-dir <data dir on that host>
```

- `--ssh` needs `--data-dir`. A stack started with `pnpm web` keeps its data in
  `~/.dipper/acme` or `~/.dipper/clients/<name>`; a hosted stack sets `DIPPER_DATA_DIR`. Ask the
  user for the host and folder when you don't know them.
- The host needs `sqlite3` 3.33 or newer. ssh runs in batch mode, so it fails at once instead of
  asking for a password. When it fails to connect, ask the user to check their ssh access.

## What the output shows

- A header: the title, the owner's email, start and last message times, whether the owner removed
  it from history, and the thread's total AI model calls, tokens, and cost.
- Every transcript entry in order, numbered `#<entry id>` so you can point at one:
  - `person`: what the person typed, with `[image …]` for attachments.
  - `system`: the prompt sections sent that turn, by name and size, and tools added (`+`) or
    removed (`-`). The first turn sends the whole prompt; later turns send only what changed,
    usually `now` and `page`. `--full` prints the text.
  - `agent`: the model, tokens in (cached) and out, cost, time, and stop reason (`stop`,
    `toolUse`, `error`, `aborted`). Then its thinking, its words, and each tool call (`→ tool (call
    id)`) with its arguments. `! …` is the error the AI model provider returned.
  - `←` results: the tool, `ok` or `failed`, the call ID that matches the call, and its result.
    `run_command` is the generic runner; its arguments name the Dipper command it ran.
- Long tool arguments, results, and thinking are cut at 1,500 characters unless `--full`.
- `unrecognised entry` is a record the reader doesn't know, printed raw. A warning about the
  schema means Pi Durable changed its storage; update `scripts/thread/` to match.

## When it can't

- No stack has the ID: ask which client and machine it came from.
- The code is in `scripts/thread/`: `read.ts` runs the query, `thread.ts` parses the entries, and
  `format.ts` prints them. Fix it there, with a test, when the output is wrong.
