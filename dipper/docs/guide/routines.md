---
title: Schedule a routine in chat
for: everyone
commands: [routine.list, routine.get, routine.create, routine.update, routine.pause, routine.resume, routine.run, routine.runs, routine.preview, routine.remove, skill.list]
---

# Schedule a routine in chat

A routine is a question Dipper asks itself on a schedule, with the answer waiting
in chat when you arrive. When a run has news, a question or a failure, its
conversation also appears in your [Inbox](inbox.md). Use one for the report you’d otherwise rebuild each
week: Monday’s sales summary, a month-end refund review, a daily stock check.

A routine can run your own wording or a saved [skill](skills.md). It can repeat,
or run just once, such as “check this again tomorrow.”

**Who can do this:** Anyone with chat can schedule routines, viewers included, in workspaces where
routines are set up. A routine is yours alone. Each run uses the access you have at that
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
   (**Run now**) and a pause toggle.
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
answer stays in chat, and the email links to the routine.

If you can see customers’ personal data, the email says only that your report or question is
ready, so customer details never leave Dipper. If an email can’t be sent, the message goes to your
Inbox instead and says why.

Unless it waits for a check, a routine isn’t held back by your workspace’s quiet period, so
an early-morning briefing arrives on time.

If you ask a routine to stay quiet when nothing has changed, a quiet run shows
up as a collapsed line marked **Nothing new** without marking the conversation
unread. Expand the line whenever you want to read the summary anyway.

A routine that uses AI only reads. It can’t change anything, save a draft or read a web
page, and it doesn’t stop to ask you: its report says what it couldn’t do. Reply in its
conversation to have it done. That is an ordinary chat, where Dipper asks you as usual.

When the job is the same every time, such as starting a load each Monday, ask for a
routine that just does that. It uses no AI. Dipper shows you exactly what it will do and
when, and your yes lets it do that every time. Changing what it does asks you again.

A saved function runs the same way for a routine as it does in chat, and can take up to
10 minutes. When several slow ones are due together, some wait for their turn. Quick ones and
chat aren’t held up.

A routine that uses AI can use an [outside service’s](mcp-servers.md) tool only when the
tool just reads and is set to **Always allow**.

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
