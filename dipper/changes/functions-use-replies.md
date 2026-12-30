- A saved function that changes another tool can use one change's reply in the next, such as adding
  lines to the order it just made. The first time, Dipper shows what it would change and asks. You
  can allow it once, or until its code changes: it then runs for you without asking, in chat or on a
  schedule, up to its limit of changes. `function.approval.list` shows what you allowed, and
  `function.approval.revoke` takes it back. Upgrade step: none.
- Breaking: `function.apply` makes each change as the function runs. A run that fails or reaches its
  limit partway keeps the changes it already made and says which, where it used to make none, and a
  routine then pauses. `function.apply` no longer takes `seen`. Upgrade step: leave `seen` out of
  calls to `function.apply`, and check that functions which make changes can stop halfway.
