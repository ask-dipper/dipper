---
title: Schedule a routine in chat
for: everyone
commands: [routine.list, routine.get, routine.create, routine.update, routine.pause, routine.resume, routine.run, routine.runs, routine.grant.revoke, routine.remove, skill.list]
---

# Schedule a routine in chat

A routine is a question Dipper asks itself on a schedule, with the answer waiting
in chat when you arrive. Use one for the report you’d otherwise rebuild each
week: Monday’s sales summary, a month-end refund review, a daily stock check.

A routine can run your own wording or a saved [skill](skills.md). It can repeat,
or run just once, such as “check this again tomorrow.”

**Who can do this:** Anyone with chat can schedule routines, viewers included, in workspaces where
routines are set up. They’re personal. Each run uses the access you have at that
moment and counts toward your workspace’s AI usage. You can have up to ten
active routines.

## Create a routine

1. Open **Ask** and describe the report, the period it covers and when you want it:

   > Every Monday at 9 am, compare last week’s orders with the week before.
   > Break down the change by channel and always send me the summary in chat.

2. Dipper shows the prompt it will run and the schedule, in your workspace’s
   time zone. Read both. Then choose **Create & test now** to run it once
   straight away, which is the quickest way to find out whether the report is
   what you wanted. **Create without running now** only sets the schedule.
3. Find the routine in your recent conversations. Each recurring routine keeps
   its own conversation, with a new section for every run. From there you can
   see the next run, choose **Run now** or pause it.
4. To change a routine, reply in its conversation: “From now on, leave out
   wholesale orders.” Dipper proposes an update to the routine’s instructions
   for you to approve.

For a one-time follow-up, stay in the chat you’re in and ask “Check these same
numbers again tomorrow at noon in this conversation.”

## Where answers go and what a routine may do

A routine reads your data and writes its answer in chat. It doesn’t email you.

If you ask a routine to stay quiet when nothing has changed, a run with nothing
to report shows as a collapsed line marked **Nothing new**, and the conversation
isn’t marked unread. Expand the line to read the summary anyway.

A routine that needs to do more than read, such as publishing a draft, pauses
and asks you first. If you choose **Allow always for this routine**, it keeps
that one permission for later runs. Review these under the routine’s permissions
and revoke any you no longer want.

## Troubleshooting

- **A report is missing.** Ask “When did my Monday routine last run?” Dipper
  skips a run when the workspace has reached its monthly AI limit, and pauses
  a routine that’s waiting for your answer or keeps failing. The routine’s
  conversation says which happened. Deal with the cause, then resume it.
- **The report isn’t what you wanted.** Reply in the routine’s conversation with
  what to change. Fixing the instructions once is better than correcting every
  run.
- **You only want to hear about problems.** That’s an [alert](alerts.md): an
  email when a number crosses a threshold, and silence otherwise.
- **You need it more often than hourly.** Routines run once an hour at most.
