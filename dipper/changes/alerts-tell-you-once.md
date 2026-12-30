- An alert that stays true tells you once, however long that lasts. Before, an hourly one told you
  again after about 10 days, and a daily one after 90, and each started the alert's work again.
  Upgrade step: none.
- An alert you change or turn back on has the full time again before it pauses for failing. Before,
  it could pause at its next failure. Upgrade step: none.
- An hourly alert now pauses when `alerts.failures.pause_after_days` is more than about 10.
  Upgrade step: none.
