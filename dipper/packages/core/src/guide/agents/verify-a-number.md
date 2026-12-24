---
description: Reconcile conflicting figures or check a dashboard value.
for: everyone
commands: [dataset.run, app.check, freshness.list]
---

## Reproduce before explaining

Identify the two figures, their sources and the intended calculation. For simple
arithmetic show the formula and result directly. For conflicting reports, record
each side's actual scope before correcting either. Don't change a saved definition,
a filter or access just to make the values agree.

1. Read the metric definition with `discover`. Check its date basis, units, currency,
   inclusion rules, distinct counts and denominator. Distinguish an amount from a
   rate and a ratio of totals from an average of row ratios.
2. For a card use `app.get` or `app.draft.get` for the relevant version. Identify the
   component, bound fields, calculations, fixed segments, hub and page inputs.
   Inspect `app.filters` for partial connections. Run `dataset.run` with those inputs
   and draft: true only for the draft. Check which rows the card actually uses.
3. Compare the actual periods, time zone and asOf on each side. Use `freshness.list`
   for upstream delays. A source can be newer than a saved result. A missing or
   restricted value isn't zero. Never bypass restrictions to reproduce a figure.
4. Independently query the same measure with `query.run` at the intended level.
   Compute totals directly rather than adding displayed rows. Look for row limits,
   duplicated rows, comparisons using another date field and rounding before summing.
   For a rate compare numerator and denominator separately.

## Locate the first difference

Change one condition at a time. Split both sides by day, then one useful group
within the first differing day. If an amount disappears on one day and reappears
on the next, inspect time zones and date fields around midnight. Don't claim
that was the cause until the aligned results reproduce it.

For a KPI or visible driver run `app.check` with the same inputs and independent,
unrounded expected values, including the comparison when shown. Name the component
and, for a driver, the node. Set expand: true for a node in a collapsed branch, and hub
when the person reads the app in a hub. For other charts check the bound fields in the dataset
and inspect the component result. A successful render doesn't verify a number.

Report both figures, their difference, the smallest scope where they diverge
and the evidence for the explanation. Distinguish a rounding difference from
a different population. If one side is inaccessible, state exactly what remains
unverified. Never publish to verify, and ask before making a correction.
