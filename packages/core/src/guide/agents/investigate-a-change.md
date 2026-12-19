---
description: Explain a change by checking events, contributions and mix.
for: everyone
commands: [stats.anomaly, stats.trend, stats.drivers, stats.correlate]
---

## Establish the change

Use this for “why?” and sustained shifts, not for a lookup. Start with the defined
metric, scope and comparison the person means. Check `discover` and reuse verified
results. If periods need aligning use `guide.get` with name compare-periods.
If two sources disagree, first use name verify-a-number. Don't explain a reporting
gap as a change in the business.

Use `query.run` to measure the change at the original level before splitting it.
Look across time to locate the first shift and see whether it persists. Use
`stats.anomaly` for an unusual point or `stats.trend` for a sustained pattern.
Inspect the returned periods, expected range and limitations. Too little history
means no verdict. An ordinary variation can still matter to a target.

## Account for the difference

1. Check `event.list` for visible events over both periods. A matching date is a lead,
   not a cause. If a promotion affected one region, check that region against its
   own baseline and look for the same movement elsewhere.
2. Choose two or three relevant splits from `discover`, one at a time. Use
   `query.run` for both periods with the same filters. For additive totals rank
   groups by signed change, including offsets. A fall of 120 in one group and a
   rise of 20 elsewhere explain a net fall of 100. Check the sum against the
   original result. Don't add overlapping explanations from different splits.
3. For a rate or average get both underlying totals. Compare each group's rate
   and share of the denominator in both periods. If every group's rate stayed
   flat but more activity moved to a lower-rate group, the mix changed. Don't
   average rates or sum distinct counts across overlapping groups. If the counts
   are unavailable, say which explanation you couldn't test.
4. Check the largest differences with `stats.compare` when there are comparable
   observations. It compares means, not contributions to a total. Use
   `stats.drivers` for traits of a customer group versus everyone else, not
   for decomposing a time change. Use `stats.correlate` for two series moving
   together. Report how many relationships you checked. Never infer causation.

## Answer the question

Lead with the size and dates of the change, the strongest verified contributor
and any offset. Separate what changed from possible explanations. Say whether
it was unusual and whether it matters to a known decision. Stop when the evidence
answers the question. If it doesn't, name the specific missing check.
