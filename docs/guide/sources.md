---
title: Follow a number to its source
for: everyone
commands: [note.overview, note.references, note.resolve, note.mentions, note.citations, note.get, note.wording, lineage.get]
---

# Follow a number to its source

Before you put a number in front of your board, you want to know where it came
from. Dipper lets you trace any chart or chat answer back through the metric it
uses, the data that feeds the metric and the notes that shaped the answer. You
can also go the other way and see which reports depend on a number before
someone changes it.

**Who can do this:** Everyone can follow the trail as far as their access allows. Correcting a note
takes permission to edit that note.

## Check a chart or metric

1. On an app, open **App context**, or choose the book icon on one chart. On
   the Metrics page, choose **Metric context**.
2. Read **Overview** first. It gives the definition, what the number depends
   on, the assumptions behind it and recent changes. Dipper assembles it from
   saved definitions and notes, without asking an AI model.
3. Follow **Depends on** to walk from the chart to its dataset, then its
   metric, then the source the data came from. **Used by** goes the other way.
   The back arrow retraces your steps.
4. Choose **Open in Context** to read the [notes](context.md) attached, or
   **References** to list everything that links here. If you have a question
   about what you’re looking at, switch to **Ask Dipper**. Your selection
   carries over, and nothing is sent until you type.

## Check a chat answer

Choose **Context** under an answer to see the definitions and notes Dipper
used. Open one to read where it came from and what evidence supports it.

If a note steered the answer wrong, you have two options. **Correct note**
fixes the note itself, if you’re allowed to edit it. **Retry without this
note** asks the question again in a fresh chat with that note left out, which
shows you how much it mattered.

To point Dipper at a particular note or item, type **@** in the Ask box and
pick it.

A note can guide how Dipper answers. It can’t give anyone access to data, and
it can’t change [what a metric counts](metrics.md).

## Use lower-cost wording

On some workspaces the overview offers **Use lower-cost wording**. It sends
an excerpt of the definitions and verified notes you can read to the AI model
named beside the option, to produce a smoother summary. It draws on the same
monthly AI allowance as chat.

## Troubleshooting

- **A note is marked Unverified.** It can still guide an answer, but nobody has
  checked it. Weigh the answer accordingly.
- **A note is marked Stale or Disputed.** It [needs a fresh check](context-health.md)
  before you rely on it.
- **The trail stops early.** You’ve reached something you don’t have access to.
  Ask an admin if you need to see further.
- **Lower-cost wording didn’t change anything.** If that model is unavailable
  or the monthly limit is reached, Dipper keeps the original overview. Whoever
  hosts your workspace controls this option with `models.overview` in
  `dipper.config.yaml`.
