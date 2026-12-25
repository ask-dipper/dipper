---
title: Save steps as a workflow
for: everyone
commands: [workflow.list, workflow.get, workflow.run, workflow.draft, workflow.remove, draft.publish, routine.create, run.get, run.retry]
---

# Save steps as a workflow

A workflow is a list of steps Dipper runs for you, one after another, where each
step can use what the one before it found. “Find last week’s new customers, group
them, name each group, then send the groups to Sam” is four steps, and one
workflow.

Use one when you want the same steps done the same way each time. When each time
needs judgment, save a [skill](skills.md) instead.

**Who can do this:** Anyone can run a published workflow. Editors and developers
can write one. It runs with your access, so it reads and does only what you could
yourself.

## Make a workflow

1. Open **Ask** and describe the steps, in order:

   > Make a workflow: find last week’s new customers, group them by what they
   > spent, name each group, and send the result to @sam.

2. Dipper tries each step, saves a draft and runs it. Open the link it gives you to
   see each step and how it went.
3. Ask for changes in the same chat until it’s right.
4. Say “Publish it.” Dipper asks you to confirm. Everyone in your workspace can
   then run it.

## Answer a step that asks

A step that only reads runs by itself. A step that sends or changes something
waits for you: it appears in your [Inbox](inbox.md) under **Needs you**, with
exactly what it would do. Choose **Allow** to go on, or **Decline** to end the run
there. Nobody can answer for you.

## Run it every week

Ask “Run this every Monday at 9 am, for the week before.” The result arrives in
your Inbox. If a run starts late, it still covers the week it was meant for. See
[routines](routines.md).

## Troubleshooting

- **A step failed.** Your Inbox says which one and why. Open **See its steps**, fix
  the cause, then choose **Try again**. Dipper carries on from that step and
  repeats nothing it already did.
- **A step says it may or may not have happened.** Dipper was cut off partway
  through a change and never repeats one by itself. Look at whether it happened
  before you try again.
- **You changed a workflow and a run still did the old thing.** A run keeps the
  steps it started with. Start a new one.
- **You can’t remove a function or a workflow.** Something still uses it. Dipper
  names what does.
