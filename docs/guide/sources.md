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

1. On an app, open **App context** or click the book icon on a single chart. On
   the Metrics page, choose **Metric context**.
2. Read the factual overview that opens in the side panel. It gathers the
   definition, what the number depends on, any assumptions behind it and recent
   changes — assembled directly from your saved definitions and notes, without
   calling an AI model.
3. Follow **Depends on** to walk from the chart to its dataset, then its metric,
   then the source the data came from. **Used by** goes the other way, and the
   back arrow retraces your steps.
4. If you want to ask a question about what you’re looking at, switch to the
   **Ask Dipper** tab at the top of the panel — your selection carries over, and
   nothing is sent until you type. To see the full page of attached
   [notes](context.md) and **References** (everything that links here), choose
   **Open in Context** to switch between its **Overview**, **Context** and
   **References** tabs.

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
  or your workspace’s monthly limit is reached, Dipper keeps the original
  factual overview. Whoever hosts your workspace turns this option on or off.
