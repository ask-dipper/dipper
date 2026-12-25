---
title: Schedule a routine in chat
for: everyone
commands: [routine.list, routine.get, routine.create, routine.update, routine.pause, routine.resume, routine.run, routine.runs, routine.grant.add, routine.grant.revoke, routine.remove, skill.list]
---

# Schedule a routine in chat

A routine is a question Dipper asks itself on a schedule, with the answer waiting
in chat when you arrive. When a run has news, a question or a failure, its
conversation also appears in your [Inbox](inbox.md). Use one for the report you’d otherwise rebuild each
week: Monday’s sales summary, a month-end refund review, a daily stock check.

A routine can run your own wording, a saved [skill](skills.md) or a [workflow](workflows.md). It can repeat,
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
   its own conversation, with a new dated section for every run. The bar at the
   top of that conversation shows when it runs next and gives you the play icon
   (**Run now**), a pause toggle and **Permissions**.
4. To tweak a routine, just reply in its conversation: “From now on, leave out
   wholesale orders.” Dipper proposes an update to the routine’s instructions
   for you to approve.

For a one-time follow-up, stay in your current chat and ask “Check these same
numbers again tomorrow at noon in this conversation.”

## Start a routine from a message

A routine can wait for a coworker’s message instead of a time. In
[Inbox](inbox.md), open **Inbox settings**, choose whose messages start it and
say what Dipper should do, such as “Check the orders mentioned and report any
missing days.” Then choose **Create routine**.

Each run shows the message that started it. It can read on its own, but it asks
before every change, whatever you’ve allowed before.

## Where answers go and what a routine may do

![A routine runs a prompt or saved skill on a schedule in its own chat thread, whereas an alert messages you only when a single number crosses a threshold.](diagram:alerts-vs-routines)

A routine writes its answer in chat — it doesn’t email you — and it isn’t held
back by an alert quiet period, so an early-morning briefing arrives on time.

If you ask a routine to stay quiet when nothing has changed, a quiet run shows
up as a collapsed line marked **Nothing new** without marking the conversation
unread. Expand the line whenever you want to read the summary anyway.

A routine that tries to do more than read — such as publishing a draft — pauses
and asks you first. If you choose **Allow always for this routine**, it keeps
that standing permission for that specific target on later runs. Open
**Permissions** at the top of the conversation to review or revoke those grants
at any time.

Tools of [outside services](mcp-servers.md) follow their own settings: one set to
**Always allow** runs without asking in a routine too, and one set to **Ask first**
waits for you every time.

## Troubleshooting

- **A report is missing.** Ask “When did my Monday routine last run?” Dipper
  skips a run when a monthly AI limit is reached, and pauses
  a routine that’s waiting for your answer or keeps failing. The routine’s
  conversation says which happened. Deal with the cause, then resume it.
- **The report isn’t what you wanted.** Reply in the routine’s conversation with
  what to change. Fixing the instructions once is better than correcting every
  run.
- **You only want to hear about problems.** That’s an [alert](alerts.md): a
  message when a number crosses a threshold, and silence otherwise.
- **You need it more often than hourly.** Routines run once an hour at most.
