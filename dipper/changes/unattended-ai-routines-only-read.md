- Breaking: a routine that uses AI now only reads when it runs by itself. It can't change anything,
  save a draft, read a web page or use an outside tool that changes things, and its report says
  what it couldn't do. Standing permissions are gone, with `routine.grant.add`,
  `routine.grant.revoke`, _Allow always for this routine_ and the Permissions button. Existing AI
  routines keep running, read-only: saved permissions are erased, and questions still waiting from
  a run are closed without running anything. Replying in a routine's chat works as any chat.
  Routines without AI are unchanged. Upgrade step: for a change that must still happen on a
  schedule, make a routine with a task and no AI.
