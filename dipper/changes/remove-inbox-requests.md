- Breaking: Inbox requests are removed. You can no longer ask a colleague to approve exact commands:
  `inbox.request`, `inbox.answer` and `inbox.discuss` are gone, with request emails and receipts. Ask
  someone who can make the change to make it. On upgrade, unanswered requests are closed and never
  run. One that may have been cut off partway is marked unknown, for its approver or an admin to
  check. Old request items are kept but no longer shown. Upgrade step: answer any request you still
  want carried out before upgrading, and change any script that calls these commands.
