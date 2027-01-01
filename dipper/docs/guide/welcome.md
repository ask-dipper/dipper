---
title: Welcome to Dipper
for: everyone
commands: [docs.search, docs.get, discover, query.run, app.list, metric.list, view.open]
---

# Welcome to Dipper

Dipper is your business’s data, acted on. It’s a business intelligence (BI) tool
you can also build on, and you don’t need a data team to use it. It brings your
data together, shapes it into numbers you can trust and shows them in a dashboard,
a spreadsheet, an alert or an answer in chat. You can act on what you see,
including by sending changes back to other tools you’ve connected.

Asking a question is the quickest way to start. Type “Did we get more orders last
week?”, check how Dipper worked it out, then turn the answer into a chart your
team opens every Monday.

You don’t need to write a query or know how the data is stored. Dipper loads your
orders, ad spend and other numbers from the tools you already use, such as Shopify.
Each number is defined once, so “net revenue” means the same thing in chat, on
a dashboard and in an alert. Nobody has to rebuild a spreadsheet every week
to keep it that way.

## Where to start

If your workspace admin has added you, [sign in](sign-in.md) on a laptop or
desktop. Dipper doesn’t open on phones, but you can
[use it from Claude or ChatGPT](external-chat.md) there.

What you can do depends on your [role and access](access.md):

- **Reading dashboards and asking questions (Viewers):** Open **Home** for your
  daily numbers, [ask a question in chat](ask-a-question.md), or
  [open an app](use-an-app.md) and change its dates and filters.
- **Building for your team (Editors):** [Turn a chat answer into a dashboard](build-an-app.md),
  [group related apps into a hub](hubs.md), and [share them](share-an-app.md).
  Everything stays in a draft until you publish.
- **Connecting tools and defining metrics (Developers):** Follow
  [How Dipper builds a pipeline](how-dipper-builds-a-pipeline.md) to connect
  Shopify or other sources, shape reporting tables and define metrics.
- **Managing people and workspace settings (Admins):** Add colleagues, organize
  groups and scopes, and track AI usage in [Settings](workspace-settings.md).

## Get started with a question

Choose **Ask** in the top right corner (or press **⌘J** / **Ctrl+J**) and type a
question the way you’d ask a colleague:

> How many orders did we get last week? Compare that with the week before.

You get a number or a chart, with the dates it covers and an **As of** time that
tells you how current the data is. [Ask your first question](ask-a-question.md)
walks you through checking an answer and following up.

To jump anywhere quickly, click **Ask Dipper or search…** in the top bar (or
press **⌘K** / **Ctrl+K**). From one box you can open apps, hubs and metrics,
run saved skills, or send a question straight to chat. Press **?** on any page
to see all keyboard shortcuts.

If chat isn’t set up in your workspace, or an admin turned it off, **Ask** says so
and names who can help. You can still search, read and filter every app shared
with you.

## Dipper vocabulary

![One governed metric like Net revenue feeds a chart in chat, a dashboard app, and a tabbed Trading hub.](diagram:vocabulary)

- A **metric** is a number your team has agreed how to count, such as orders or
  net revenue. When a dashboard and Shopify disagree,
  [check what the metric counts](metrics.md).
- A **chart** is one view of a metric: orders by day as a line, or revenue by
  sales channel as bars. Charts appear in chat answers and on dashboards.
  [Choose a chart](charts.md) helps you pick one.
- An **app** is a page you come back to. Most apps are dashboards, which keep
  several charts together under one set of filters. A [spreadsheet](spreadsheets.md)
  is an app too.
- A **hub** groups related apps into tabs with shared filters, such as a Sales
  hub with one tab for orders and another for returns. See
  [Group apps into a hub](hubs.md).

In short: a metric is the definition, a chart shows it, and an app keeps charts
together for your team.

## Keep an eye on a number

[Choose what appears on Home](home.md) for a quick daily check. For a closer look,
[open an app](use-an-app.md) and change its dates and filters.

Want Dipper to do the checking? Set an [alert](alerts.md) for a message when a number
crosses a threshold, or a [routine](routines.md) for a regular briefing in chat.
Both reach you in your [Inbox](inbox.md).

## Reuse and explain your work

Check **Apps** for dashboards your team already uses. Type `/` in chat to
find [skills](skills.md) that repeat a familiar job. When a number needs
extra explanation, like a flash sale, [record an event](events.md).

## See where your data comes from

[How Dipper builds a pipeline](how-dipper-builds-a-pipeline.md) explains how numbers
get from a tool like Shopify into your charts. To see how current a number is,
[check how fresh your data is](freshness.md).

## If you get stuck

- **Can’t open your workspace?** [Check your sign-in options](sign-in.md).
  If you’re signed in but can’t see an app, ask its owner to check your access.
- **A number looks wrong?** Start with [what the metric counts](metrics.md) and
  [how fresh the data is](freshness.md). Most surprises come from one of those two.
- **Not sure whether Dipper can do something?** Ask in chat: “What can you do?”
  or “How do I share this chart?” Dipper searches these same docs and answers
  based on your [access](access.md) and the tools connected to your workspace.
