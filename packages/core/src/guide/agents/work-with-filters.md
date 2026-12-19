---
description: Map dashboard filters, set defaults and verify affected cards.
for: editors
commands: [app.filters, input.options]
---

## Choose the scope

“Show this quarter” changes the current view. Use `view.open` with the app and input
values; don't save a draft. “Make this quarter the default for everyone” changes the
app. If scope is unclear, ask before saving. Distinguish a hub's shared filter from
the app input it controls.

Read `app.get` and any shared draft with `app.draft.get`. Inspect `app.filters` with
draft: true for an existing draft. Note which cards respond fully, partly or not
at all, and any fixed restrictions. Use `input.options` for available values where supported.
Don't guess a field from a display label or bypass a lock.

## Change the right sources

1. Use `command.describe` for the specific `app.edit` op. For input.configure supply name
   and connections, each with card, source and field from the picker. A null field
   disconnects that source. Use connections: [] for settings alone.
2. A calculation may depend on multiple sources. Map every intended source, including
   comparison and trend data. A driver tree is one card. Don't silently leave one side
   of a ratio unfiltered. Explain any source that can't be connected.
3. Set only the requested label, default, required, locked or multiple settings.
   Keep a valid shared default for a required filter. For non-equality operators use
   rule with op and args instead of default. Clear the alternative with null.
4. Reread `app.filters` after each edit. Two cards that shared a dataset can now have
   different source IDs. Use the new IDs, not ones from the previous read.

## Offer segment choices

Find published segments with `discover`. For a fixed restriction prefer a matching
segment in the dataset's segments to duplicating its logic. For an optional picker,
use input.add with type select, multiple: true, segments: true and actual segment IDs
from one cube as options. Connect only requested datasets reading that cube directly
via segmentInputs: ["$buyers"] for an input named buyers. Preserve fixed segments.
All selected segments must match. Clearing the picker adds no restriction.
Set a shared starting value with input.update set.default (array for multiple, null to clear).

## Check what changed

Run `app.check` on the draft with the default and again with a contrasting valid choice.
Check affected values against `dataset.run` with the same inputs, including calculations
downstream. Check that unrelated cards stayed unchanged. Report any partially connected
cards, failures and what will become the shared default. Leave publishing to the person.
