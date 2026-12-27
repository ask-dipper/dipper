---
title: Ask your first question
for: everyone
commands: [discover, query.run, answer.show, answer.chart, metric.list, freshness.list, conversation.list, conversation.get, conversation.create, conversation.send, conversation.wait, conversation.answer, conversation.answer.export, answer.export, conversation.invite, conversation.people, conversation.person.remove, conversation.leave, person.list]
---

# Ask your first question

Ask about your store in plain English and get back a number, a chart or a table
from your own data. Every answer shows the dates it covers and what it counted,
so you can check it before you pass it on.

**Who can do this:** Anyone whose workspace has the **Ask** button can use chat. Dipper answers only
from data you have access to, so two people can ask the same question and one
may be told a number is restricted.

## Ask, check and follow up

1. Choose **Ask** in the top right corner (or press **⌘J** / **Ctrl+J**). Chat
   opens over the dashboard without resizing the charts. Drag the grip at the
   top to uncover a chart, or select it and press Enter to switch sides.
   Drag the top or left edge to resize the popup. Make it wide enough, or expand it to
   the full page, and your earlier chats show in a list beside it.
   On a narrow screen, chat fills the page.

   Type a question the way you’d ask a colleague — naming the
   number and the time period gives Dipper the clearest starting point:

   > How many orders did we get each day last week?

   Not sure what to try? A new chat suggests a few starter questions. Click any
   of them to send it.

2. Clarify any ambiguous metric. If you type a word that could mean more than
   one metric — like “revenue” when your workspace tracks both gross and net
   revenue — a **Did you mean** menu pops up with each option’s definition. Pick
   the one you want. If you send your question without picking, Dipper asks
   before answering rather than guessing.

3. Check the answer before you pass it on:

   - The **As of** time tells you how current the data is.
   - Hover over a highlighted metric name to read its definition, or over a
     number to see the dates and filters behind it.
   - Open the answer’s **…** menu. Its first line summarizes what Dipper looked
     up (such as “Orders by day, last 7 days, all channels”), and **View as
     table** shows the exact figures behind a chart.

4. Follow up naturally in the same chat. Dipper remembers what you just looked
   at, so you don’t need to repeat yourself:

   > Which day changed the most compared with the same day the week before?

## Ask about a chart you’re already viewing

You don’t have to start from a blank chat. On any dashboard, hover over a chart
and choose **Ask about this** to ask about the whole chart. To ask about a
specific value, click a bar or a date on a line chart, then choose **Explain
this**, **Break this down** or **Ask a question**. Dipper drafts the question for
you to edit, and sends nothing until you do. If several lines share that date,
pick the series you want first. This also works on charts that calculate values from
other datasets. The message box keeps your selection, dates and filters even if
you change the dashboard before sending.

## Keeping or sharing an answer

Chat answers stay private to you unless you
[invite coworkers into the chat](#ask-together), so you can explore freely. When
an answer turns out to be worth keeping, you can [try another chart](charts.md),
[add it to a dashboard](build-an-app.md) or [write a skill](skills.md) so your
team can repeat the work on fresh data.

Under an answer with a chart, a table or a number, **Alert me** sets up an
[alert](alerts.md) and **Repeat this…** schedules a [routine](routines.md). **Keep as an
analysis** turns the work into [steps you can rerun](analyses.md), if you can make one.

## Ask together

You can invite coworkers into a chat, so you can work on a question together.
Choose the person icon at the top of the chat, then pick people or a whole team.
Each person gets an invitation in their [Inbox](inbox.md).

- **They see everything in it**, past and future, including numbers and personal
  data they can’t normally see. You’re responsible for what you share.
- **Dipper answers each person with their own access**, not yours.
- **Dipper answers one person at a time.** Other people’s messages wait in line,
  and the chat shows whose turn it is.
- **Only the person who asked for a change can allow it.** Dipper always asks
  first in a shared chat.

Choose the faces at the top to see who is in the chat, remove someone or leave. A
chat holds up to 20 people. If you don’t see the icon, an admin turned shared
chats off.

Someone removed from Dipper loses the chats others invited them to. If they, or
someone new with their email address, are added later, invite them again.

## Ask from a terminal

If you use the `dipper` command, you can hold the same conversations there:

```
dipper ask --as you@company.com "What was net revenue last week?"
```

It waits and prints the reply. If Dipper asks you something first, such as
whether it may publish an app, it prints the command for each answer. Add
`--conversation` with a conversation’s ID to carry on, and `--attach` to send an
image or a CSV file. `dipper help conversation` lists the rest.

To save a chart or table as a CSV or PNG file, `answer.export` runs a query of
your own, and `conversation.answer.export` saves an answer from a chat.

## Troubleshooting

- **The total looks wrong.** [Check what the metric counts](metrics.md) and
  compare the **As of** time with the period you asked about. Today’s orders may
  still be coming in, so ask for complete days if you want a number that won’t move.
- **Dipper answered a different question.** Say what to change: “I meant orders
  placed, not orders shipped” or “Use calendar weeks starting Monday.”
- **Ask doesn’t open the chat?** Click it to see why: chat isn’t set up in your
  workspace yet, or an admin turned it off. It also names who can help. You can
  still [open an app](use-an-app.md) and change its filters.
- **No action on a bar?** Use **Ask about this** for the whole chart and name the
  bar and date in your question.
