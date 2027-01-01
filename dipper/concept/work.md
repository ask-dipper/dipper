# Work

One small record of the jobs Dipper does by itself or apart from whoever asked: [routines](routines.md), their [checks](alerts.md) and [saved functions](functions.md#where-it-runs). An ordinary query or draft edit isn't one. Nor is a change a person allows in chat, which [Dipper makes as they answer](commands.md).

Each is a **job**: what kind it is, its input, whose access it runs with, and where it stands. A job is one row, and starts no other. A process takes a job that is due, runs it with ordinary code, saves, and lets go. A routine that waits for its owner's answer in its chat holds no connection, timer or process.

| State | Means |
|---|---|
| `queued` | Due now or later, or waiting for a chat |
| `running` | A process has it |
| `done` | It ran to its end |
| `failed` | It changed nothing, and says why |
| `unknown` | It was cut off while a change may have been under way |
| `cancelled` | Someone stopped it |

Git keeps what Dipper does: apps, metrics, functions and `access.yaml`. This keeps what was done. It holds no copy of a definition and no list of people.

## Access

A person's access is read from `access.yaml` when the job starts, not when it was scheduled. When they have lost it, the job fails and says so, and isn't done later. A job always runs as the person it is for.

## When something goes wrong

- Each job has one key, and the same key starts one job. A routine's key holds its due time, so each due time runs once.
- Two processes never have the same job. One that goes quiet for a minute has its jobs taken from it.
- A job that changed nothing is tried again, five times at most.
- **A job notes that it may change something before it sends anything.** One cut off after that has an unknown outcome. Dipper never repeats it, and says to check what happened. A routine's owner gets that as its run's report, and the routine pauses.
- Trying again is a new job, which someone starts. Nothing carries on a finished one.
- A process takes only the kinds of job it can do. The CLI, which has no chat agent, leaves the agent's alone.
- The app server looks for jobs that are due several times a second. Its [`work` pass](hosting.md#work-that-starts-by-itself) looks again each minute, and `schedule.run` makes that pass without a server. It does up to four at once. A saved function, which can take long, has places of its own beside those. A stopping server takes nothing new, tells saved functions to stop, and gives what is under way five seconds.

## Commands

An id that starts `r_` names a job, so it can't be mixed up with a run of Dagster's.

| Command | What it does | Who |
|---|---|---|
| `run.list` | Lists active and recent jobs, filterable by state, task, or text | Everyone, for their own. Admins see everyone's task, person, state and times |
| `run.get` | Shows where it stands, and to its person the result | Those [below](#who-can-see-it) |
| `run.cancel` | Stops it. One whose change was under way ends as `unknown` | Everyone, for a function they ran. Developers, for their own. Admins, whatever their role, for any |

## The log

It is part of the one [action log](measurement.md#the-action-log).

Every start, change, retry, stop and end adds a line, saved together with what it describes. A line is never changed or removed. The one exception is its words, which go when a person deletes the thread, chat or routine the work came from, or when finished work is forgotten.

Finished work is deleted after 365 days, with its input, state and result, and a [check](alerts.md#history) after 90. Its log stays for the contract term ([retention](privacy-and-retention.md)).

## Who can see it

The person it runs as, who alone sees its result and what went wrong. Admins see its task, person, state and times.
