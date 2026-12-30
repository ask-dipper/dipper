---
title: Schedule a routine in chat
for: everyone
commands: [routine.list, routine.get, routine.create, routine.update, routine.pause, routine.resume, routine.run, routine.runs, routine.preview, routine.grant.add, routine.grant.revoke, routine.remove, routine.transfer, routine.take, routine.lend, skill.list]
---

# Schedule a routine in chat

A routine is a question Dipper asks itself on a schedule, with the answer waiting
in chat when you arrive. When a run has news, a question or a failure, its
conversation also appears in your [Inbox](inbox.md). Use one for the report you’d otherwise rebuild each
week: Monday’s sales summary, a month-end refund review, a daily stock check.

A routine can run your own wording or a saved [skill](skills.md). It can repeat,
or run just once, such as “check this again tomorrow.”

**Who can do this:** Anyone with chat can schedule routines, viewers included, in workspaces where
routines are set up. A routine is yours alone until you
[hand it to the workspace](#hand-a-routine-to-the-workspace). Each run uses the access you have at that
moment and counts toward your workspace’s AI usage. You can have up to ten
active routines that use AI, and 25 that don’t, such as alerts.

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

To run a routine only when something happens, say what to wait for: “When orders drop below 50 in
a day, find out why.” Dipper checks on the schedule and does the work only when that’s true. If a
message is all you want, that’s an [alert](alerts.md). A routine can also
[start on new data](alerts.md#start-on-new-data), so a morning briefing never runs before the
night’s data is in.

A routine can send a [dynamic summary](use-an-app.md#read-a-dynamic-summary) too: “Email me the
summary on the Sales app each time new data comes in.”

Every routine you have is under **Routines** in your account menu, alerts included.

For a one-time follow-up, stay in your current chat and ask “Check these same
numbers again tomorrow at noon in this conversation.”

## Where answers go and what a routine may do

![A routine with only a check watches one number and sends one message when it crosses a threshold. A routine with a prompt or saved skill posts its answer in chat.](diagram:alerts-vs-routines)

A routine writes its answer in chat and tells you in your Inbox. To get a short summary by
email too, open the routine from **Routines** and choose **Email** or **Both** under
**Send to**, or ask in chat. Email needs your workspace to have email set up. The full
answer stays in chat.

Unless it waits for a check, a routine isn’t held back by your workspace’s quiet period, so
an early-morning briefing arrives on time.

If you ask a routine to stay quiet when nothing has changed, a quiet run shows
up as a collapsed line marked **Nothing new** without marking the conversation
unread. Expand the line whenever you want to read the summary anyway.

A routine that tries to do more than read — such as publishing a draft — pauses
and asks you first. If you choose **Allow always for this routine**, it keeps
that standing permission for that specific target on later runs. Open
**Permissions** at the top of the conversation to review or revoke those grants
at any time.

When the job is the same every time, such as starting a load each Monday, ask for a
routine that just does that. It uses no AI. Dipper shows you exactly what it will do and
when, and your yes lets it do that every time. Changing what it does asks you again.

A saved function runs the same way for a routine as it does in chat, and can take up to
10 minutes, or an hour if you allow it when Dipper asks. When several slow ones are due together, some wait for their turn. Quick ones and
chat aren’t held up.

Tools of [outside services](mcp-servers.md) follow their own settings: one set to
**Always allow** runs without asking in a routine too, and one set to **Ask first**
waits for you every time.

## Hand a routine to the workspace

Your routines stop when you leave. If the team depends on one, an admin or a developer
can hand it over, so it goes on without them:

1. Open the routine’s conversation and choose the person icon in the bar at the top — or, for
   a routine without AI, open it from **Routines** and choose **Yours** in the header.
2. Choose **Hand it to the workspace…**.
3. Choose the role, groups and sensitive data it may use, up to what you have
   yourself. Give it only what its report needs.
4. To let it go on reading a [service you sign in to](mcp-servers.md), such as Slack,
   tick it. Everyone who looks after the routine sees what it reports from there.
5. Choose **Hand it over**.

The routine starts a new conversation, and yours stays private. Anything you allowed it
ahead of time ends. Admins and developers with at least the routine’s access now look
after it: they read its conversation, change it and answer what it asks. Its reports
still come to you.

The same menu then lets them change its access, lend it a sign-in or take theirs back.
**Make it yours…** turns it into a personal routine again.

For a routine without AI, the dialog shows the exact task it runs, and handing it over
approves that task to run with the routine’s new access.

You can’t hand over a one-time routine, an [alert](alerts.md) or another routine with a
check, or one that uses a personal skill or makes changes in another tool with a saved
function.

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
