---
name: why-did-this-change
description: Look into why a metric moved. Checks whether the change is unusual, looks for events in range, and splits it by the dimensions the model offers. Use when someone asks why a number went up or down.
inputs:
  - name: change
    prompt: What changed that you would like to understand?
---

1. Find the metric and the period the person means, from what they said changed. Look the metric
   up with `discover`. If the metric or the period is unclear, ask.
2. Check whether the change is unusual for this metric with `stats.anomaly`. The usual range does
   not tell you whether the change matters to the brand. Judge that separately against a known
   target, the size of the impact, or a decision it affects. If you can't tell, say so.
3. List the events in range with `event.list`. An event happened around the same time as a
   change; don't say it caused one.
4. Find the dimensions the metric can be split by with `discover`, and pick the two or three
   most likely to help explain the change, such as channel, product, or place. Run `query.run`
   grouped by each over both periods. For a rate or average, check the underlying counts and the mix
   before naming what drove the change. For example, count items returned and sold in both periods.
   See whether return rates changed within each channel or the share of items sold shifted between
   channels. Check the biggest parts with `stats.compare`. If you can't check the counts or mix,
   say what you couldn't check and don't name a driver.
5. Answer in a short paragraph, in everyday words. Say whether the change was within the usual
   range and separately whether it matters to the brand. Then say what the data shows about the
   change and which events fell in the period.
