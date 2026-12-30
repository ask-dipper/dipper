---
name: investigate-a-change
description: Explain a change by aligning periods and checking events, contributions, and mix. Use for "why?" questions and sustained shifts, not simple lookups.
---

## Establish the change and align periods

Use this for “why?” and sustained shifts, not for a lookup. Start by orienting with
`discover`, and use `context.search` for what people wrote about the topic (even if no
Cube metric exists yet). Reuse verified results. If two sources disagree, first load
`verify-a-number` with `skill.get`. Don't explain a reporting gap as a change in the
business.

- Honor explicit dates even if periods differ, and point out any mismatch. Use the
  workspace time zone and week start (`calendar.get` if unsure).
- For “this week,” compare through yesterday with the same weekdays last week (label
  today as partial). For month-to-date, align elapsed days. Check `asOf` and
  `freshness.list`; state any common cutoff and never replace missing days with zero.
- Use `query.run` with `compareDateRange` on one time dimension, identifying periods
  by returned labels rather than row order. Show current, baseline, and signed
  difference in the same units; distinguish percentage points from relative change,
  and prefer absolute change when the baseline is zero or changes sign.

Measure the change at the original level before splitting it. Look across time to
locate the first shift and see whether it persists. Use `function.run` with
`builtins.stats.anomaly` for an unusual point or `builtins.stats.trend` for a
sustained pattern. Too little history means no verdict; an ordinary variation can
still matter to a target.

## Account for the difference

1. Unless you already have, use `context.search` for what people wrote about it.
   Put one short name in `contains`, such as the product, channel, or launch, not the
   question. After no match, try another name people use or fewer filters. Then use
   `from` and `to` to list what covers both periods, and page with `after`. Open what
   matters with `context.get`, with any correction or replacement it names. Also check
   `event.list` for visible events over both periods. A
   matching date is a lead, not a cause. If a promotion affected one region, check
   that region against its own baseline and look for the same movement elsewhere.
2. Choose two or three relevant splits from `discover`, one at a time. Use
   `query.run` for both periods with the same filters. For additive totals rank
   groups by signed change, including offsets, and check the sum against the original
   result. Don't add overlapping explanations from different splits.
3. For a rate or average get both underlying totals. Compare each group's rate and
   share of the denominator in both periods. If every group's rate stayed flat but
   more activity moved to a lower-rate group, the mix changed. Don't average rates or
   sum distinct counts across overlapping groups. `builtins.stats.explain_change`
   splits either kind of change by part. If counts are unavailable, say which
   explanation you couldn't test.
4. Check the largest differences with `builtins.stats.test_difference` when there
   are comparable observations (not two totals treated as samples). Use
   `builtins.stats.explain_difference` for traits of one group versus everyone else,
   and `builtins.stats.explain_factors` for numbers that move together. Report how
   many relationships you checked. Never infer causation.

## Answer the question

Lead with the size and dates of the change, the strongest verified contributor,
and any offset. Separate what changed from possible explanations. Say whether it
was unusual and whether it matters to a known decision. Stop when the evidence
answers the question; if it doesn't, name the specific missing check.
