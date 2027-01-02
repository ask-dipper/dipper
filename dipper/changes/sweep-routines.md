- A routine's report or an alert whose text holds a zero byte or half of an emoji now reaches Inbox.
  Before, Postgres refused it, so a run that had worked counted as failed. A routine with a check
  no longer starts its work again while an earlier run of it still goes. A schedule for a day that
  never comes, such as February 30, is refused instead of kept and never run. `run.history` refuses
  an `until` it can't read instead of leaving it out. Upgrade step: none.
