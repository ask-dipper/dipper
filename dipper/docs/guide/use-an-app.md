---
title: Read and filter an app
for: everyone
commands: [app.list, app.get, app.summary, app.summary.get, hub.list, hub.get, input.options, view.open, pin.add, dataset.run]
---

# Read and filter an app

An app is a page your team built to answer a recurring question, like a weekly
sales dashboard. You can change its dates and filters to look at your own slice,
such as one sales channel last month, without changing what anyone else sees.

A **hub** groups several apps into tabs. Filters you set on a hub carry over as
you move between its tabs, so you can compare orders and returns for the same month.

**Who can do this:** Anyone can open the apps shared with them and change the filters. You don’t need
to be an editor, and you can’t break anything by exploring.

## Open and filter an app

1. Open **Apps** from the top bar. Search by name, or choose **Recently opened**
   to jump back into one you used before. If you open a hub, pick the tab you
   want along the top. Click a **folder** to show the apps in it, and again to
   close it. You only see folders that hold an app you can open.
2. Set the dates and filters above the charts — for example, last month and a
   single sales channel. Every chart on the page updates, and the URL updates
   along with it. If a number shows a percentage change, check which dates it’s
   compared with. The **As of** time beside the filters tells you
   [how fresh the data is](freshness.md).
3. Ask about what you’re looking at. Open **Ask** and try “Which products
   accounted for the most orders in this view?” Dipper knows which app and
   filters you have open. To focus on a single chart, hover over it and choose
   **Ask about this**.
4. Changed too many filters? Your browser’s **Back** button steps back one
   filter change at a time. When you land on a view worth showing someone,
   [copy its link](share-an-app.md) — your filters travel with it.

Filters change the view in your browser only, so you’ll never alter the published
app or anyone else’s screen. To keep an app handy, open its **…** menu and
choose **Pin to Home**.

## Read a dynamic summary

A card tinted in your accent color, with a sparkle by its title, marks a summary
written by AI. Check important numbers against the cards. A summary can follow
your filters or keep a fixed value, such as one sales channel. It can only use
data you’re allowed to see.

Dipper reuses the last answer for the same filters and access. The published
app’s default view refreshes in the background with the owner’s access.
Other views update as needed when you open them or while they’re on screen.
**Manual only** generates the first answer and then waits for **Refresh**.
When Dipper doesn’t know when the data last changed, it checks the figures
every five minutes instead.

Choose **Refresh** for a new answer now. If it fails, check the time on the
last result and choose **Retry**. Downloads use an existing answer and never
ask the AI model for a new one.

You can also ask for a summary in chat, or have a [routine](routines.md) send it
to your Inbox or by email on a schedule or when new data comes in.

## Troubleshooting

- **The page is empty.** Your filters probably exclude everything. Widen the
  dates, then clear one filter at a time until the numbers return.
- **A chart says Restricted.** You don’t have access to the data that part of
  the app needs. That’s different from zero, so don’t read it as “no sales.”
  [Check your access](access.md).
- **You can’t find an app a colleague mentioned.** It may not be shared with
  you, or it may not be published yet. Ask them for [a link](share-an-app.md)
  and to check who can open it.
- **A number looks wrong.** [Check what the metric counts](metrics.md) before
  you report it.
