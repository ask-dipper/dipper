- When Dipper is cut off while it runs a request you allowed in Inbox, you can now say whether it ran.
  Before, the request stayed at "Check what ran" for good. Upgrade step: none.
- A request you allowed in Inbox now goes ahead even if Dipper restarts before it begins. It still
  never repeats a change that may have happened. Upgrade step: none.
- `run.answer`, `run.retry`, `run.settle` and `run.take_over` answer work that waits, and carry on
  work that failed, was cut off or lost its person. `run.get` and `run.cancel` also take the id of an Inbox request's work, which starts `r_`. Upgrade step: none.
- Dipper keeps a log of who asked for each Inbox request, what its approver was shown, what they
  said and how it ended. Deleting the thread clears the words. Upgrade step: none.
