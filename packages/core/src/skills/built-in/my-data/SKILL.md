---
name: my-data
description: Show the areas, metrics, and dimensions this person's groups can query, grouped so they are easy to scan, with a few example questions the data can answer. Use when someone asks what data Dipper has, what they can ask about, or what a metric means.
---

1. List everything this person can query with `discover` and empty text. Their groups decide
   what it returns, so don't add anything it leaves out, and don't mention what they can't see.
2. Group the metrics and dimensions into a handful of areas a person would recognize, one per
   part of the business, using the titles and descriptions `discover` returns, not the internal
   names. Name each area once, with its metrics, then the ways it can be broken
   down.
3. Keep it easy to scan: a short heading or bold name per area, a few words per metric, and no
   more than a screen. Leave out what `discover` marks as a term with no data, except to say in
   one line that it isn't tracked yet.
4. Note how fresh the data is with `freshness.list` when it is behind.
5. End with three or four example questions this brand's data can answer, each one a metric and
   a way to break it down over a recent period, built only from what `discover` returned. Offer
   to answer one.
