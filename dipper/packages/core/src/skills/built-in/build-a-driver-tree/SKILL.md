---
name: build-a-driver-tree
description: Decompose a metric into a driver tree, choose relations, and verify contributions. Use when building or editing a driver tree on a dashboard.
---

## Decide what the tree should explain

A tree is useful when someone wants to see how a number breaks down or what contributed
to its change. For a one-off question, answer it without creating an app. For an existing
tree, read `app.get` and any shared draft with `app.draft.get`. Preserve the current
inputs, IDs, and unrelated branches. For a new app load `build-a-dashboard` with `skill.get`
for the draft, review, and publication steps.

Start with the root's definition, units, period, and comparison. Find the real measures
with `discover`. Sketch one equation in business terms and confirm any ambiguous
definitions. For example, revenue equals units times realized revenue per unit only
when the amounts and units cover the same transactions. A plausible story isn't proof.

## Choose how each branch works

- For mutually exclusive parts that cover the whole use `sum`. If one part is a deduction,
  use `signed_sum` and `sign: subtract` on that child. Check whether it is already negative.
- For two factors use `product`. For a numerator followed by a denominator use `quotient`.
  Compute rates from totals, not averages of daily rates. A zero denominator is not a zero rate.
- For other exact arithmetic use `formula` over all the direct children's unique IDs, for
  example `gross_per_unit * (1 - discount_rate - refund_rate)`. Check that both rates
  use the same base. Use no more than eight children in a formula.
- Use `directional` only for related measures without an arithmetic relationship. They
  show their own change, not an amount attributed to the parent. Don't infer causation
  or use `directional` to hide an equation that fails to reconcile.

## Build and verify

1. Use one total per period. Keep `timeDimension.dateRange` and `compare: true` when comparing,
   but omit dimensions and granularity. Share a dataset for nodes with the same filters.
   For each filtered cut, create a separate dataset and check that shared inputs still
   reach it. Check both periods independently with `query.run`.
2. Describe the relevant `app.edit` op with `command.describe`. For a standalone tree use
   `component.add` with `fill: true` and no `at` on an empty app. Use `type: driver_tree`, with
   a root and nested children. Give every node a stable unique `id`, `dataset`, and `field`.
   Put `relation` on parents only. Keep the first view small: set `collapsed: true` on
   deeper branches, which load on expansion. Use `driver_tree.node.update` for a targeted edit.
3. Run `app.check` with `draft: true` and the same inputs. Give expected unrounded current
   and comparison values for the root and key visible nodes, naming `component` and `node`.
   Fix failed nodes and investigate any note about a mismatch. Check filters, signs,
   units, overlap, and missing categories before changing the relation. Test both periods.
   Check collapsed branches too, with `expand: true`.
4. Report unverified branches, residuals, and missing data. A tree that adds up can still
   have the wrong root. Don't claim a collapsed branch was checked unless you expanded it,
   or publish to test it.

To explain a change with a tree that exists, run `app.check` with `detail: true` for its
contributions and waterfall, and `splits` to break a node down by a dimension.
