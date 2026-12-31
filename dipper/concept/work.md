# Work

One record of everything that changes something, waits, or is started by a schedule. An ordinary query, check or draft edit isn't kept.

Each piece of work is a [run](../GLOSSARY.md): one task, its input, who it runs as, and where it stands. Dipper takes a run that is due, moves it one step, saves, and lets go. A wait of a week holds no connection, timer or process.

Git keeps what Dipper does: apps, metrics, functions and `access.yaml`. This keeps what was done. It holds no copy of a definition and no list of people.

## A yes

- A change shows what it would do, then waits. Only the person it runs as can say yes, or for a [routine the workspace owns](routines.md#a-routine-the-workspace-owns), someone who looks after it. An agent, a script or a schedule never can.
- **A yes is for exactly what was shown.** When the target has changed by the time the change begins, nothing runs and the person is asked again.
- Work can run as someone other than whoever asked for it. It then waits for that person's own yes, even to read, and keeps who asked.
- Where a setting lets a change go ahead unasked, such as an approval mode, the log says which.

## Access

A person's access is read from `access.yaml` when the work starts, at the yes, and before each step. When they lose it partway, the work waits and says so. An admin can stop it, or give the person their access back so they can try it again. Nobody can carry it on as themselves.

## When something goes wrong

- Two processes never do the same step. One that goes quiet for a minute has its work taken from it.
- Work that changed nothing is tried again, five times at most, and so is a change marked safe to repeat.
- **Any other change that was cut off has an unknown outcome.** Dipper never repeats it by itself. A person looks, then says whether it happened, or tries it again, which asks again.
- A process takes only work it knows how to do. The CLI, which has no chat agent, leaves the agent's work alone.
- The app server looks for work that is due each second. Its [`work` pass](hosting.md#work-that-starts-by-itself) looks again each minute, and `schedule.run` makes that pass without a server. It does up to four at once. Work that can take long, which today is [a saved function](functions.md#where-it-runs), has places of its own beside those, and isn't taken until one is free. A stopping server takes nothing new, tells long work to stop, and gives what is under way five seconds.

## Work that needs someone

Work needs someone when it is stuck, because its person can no longer do it, or when nobody knows whether its change happened. `run.needing` lists it: what it came from, whose it is, why, and since when, and never what it says. Each admin is told once, in Inbox. The notice has **Stop it** for stuck work, and asks whether a change that was cut off ran. It says so once the work needs nobody.

## Long-running work

Some work spans hours or days and several conversations, such as rebuilding a tool as a custom app, bringing in a new source, or running a multi-step migration. It is still a run, not a separate kind of object: one top-level run that parks in `waiting` between sessions and can be picked up from any conversation.

- **Structured state on the run.** A run may carry a short human `title` (such as "Rebuild Motion"), a `summary` of where it stands, ordered `steps` (each with a title, status, and optional child or Dagster run id), and `artifacts` linking to what it created or touched (drafts, published subjects, external runs, and conversations). Updates are atomic so two turns never overwrite each other.
- **Markdown notes in the log.** People, agents, and functions working on a run can append short markdown notes to its log: decisions settled, data-gap findings, row counts, or session handoffs. Because notes are append-only lines, a background function and a chat turn never clobber each other, and every note sits in chronological order beside `started`, `agreed`, `failed`, and `done`. Each note is size-capped (8 KB) so raw data dumps don't land in the log.
- **Picking up in a new chat.** Any new conversation finds active or recent work with `run.list` and loads its title, state, linked artifacts, and notes with `run.get`, without reading the full transcripts of earlier conversations.
- **One person first.** Initially a long-running run belongs to one person across their own conversations. Delegating a child step to run as another person (such as an editor handing off a missing pipeline to a developer under that developer's own access and approval) is a later extension.

## Commands

An id that starts `r_` names a piece of this work, so it can't be mixed up with a run of Dagster's.

| Command | What it does | Who |
|---|---|---|
| `run.start` | Opens a long-running run parked in `waiting` | Everyone, for their own |
| `run.list` | Lists active and recent top-level runs, filterable by state, task, or text | Everyone, for their own and what they asked for. Admins see task, person, state and times |
| `run.get` | Shows where it stands, including its state, artifacts, and notes | Those [below](#who-can-see-it) |
| `run.update` | Updates a run's title, summary, steps, or linked artifacts | The person it runs as, or an agent in their turn |
| `run.note` | Appends a short markdown note to a run's log | The person it runs as, an agent in their turn, or a function running inside it |
| `run.needing` | Lists [work that needs someone](#work-that-needs-someone) | Everyone, for their own and what they asked for. Admins, for everyone's |
| `run.cancel` | Stops it and all it started | Everyone, for a function they ran. Developers, for work that is theirs or that they asked for. Admins, whatever their role, for any |
| `run.answer` | Says yes or no to exactly what it asks | The person it runs as. Never an AI model |
| `run.retry` | Tries it again from where it stopped. A change asks again | The person it runs as |
| `run.settle` | Says whether a change that was cut off happened | The person it runs as, or an admin. Never an AI model |

Today this holds [Inbox requests](inbox.md#requests), the runs of [saved functions](functions.md#where-it-runs), the runs of [routines](routines.md) and their [checks](alerts.md), long-running interactive work (`run.start` / `run.list` / `run.update` / `run.note`), and the changes a person [answers about in chat](#changes-in-a-chat).

## Changes in a chat

- A question waits in its chat until the person answers. From the answer on, this keeps it: who said yes or no, to what, and how each change went.
- Changes asked about together are made in order. When one is cut off, the rest don't run.
- When Dipper stops partway, it goes on by itself and the chat hears how it ended, once. A message the person sends meanwhile stops nothing.
- A chat's changes run with its owner's access, so nobody else can carry them on.

## The log

It is part of the one [action log](measurement.md#the-action-log).


Every start, question, yes, no, change, retry, note and end adds a line, saved together with what it describes. A line is never changed or removed. The one exception is its words — including any markdown note body — which go when a person deletes the thread, chat or routine the work came from, or when finished work is forgotten.

Finished work is deleted after 365 days, with its input, state, note bodies and result, and a [check](alerts.md#history) after 90. Its log stays for the contract term ([retention](privacy-and-retention.md)).

## Who can see it

Whoever it runs as and whoever asked for it. Only the person it runs as sees its result, structured state (`summary`, `steps`, `artifacts`), and markdown note bodies, which can hold data the other can't open. Admins see its task, person, state and times.
