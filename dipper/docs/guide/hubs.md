---
title: Group apps into a hub
for: everyone
commands: [hub.list, hub.get, hub.save, hub.remove, version.list, version.restore, pin.add, pin.remove]
---

# Group apps into a hub

When your team jumps between three dashboards every Monday — orders, returns and
paid marketing — it’s annoying to pick the same date range and sales channel
three times. A **hub** gathers related [apps](use-an-app.md) into tabs on one
page with shared filters, so setting “last month” once updates every tab as you
switch between them.

**Who can do this:** Anyone can open a hub if they have access to at least one
app inside it, and they’ll see only the tabs they’re allowed to open. Editors
and developers create, edit, remove and restore hubs.

## Create a hub

1. Open **Apps** from the top bar. In the left rail, choose **New hub**.
2. Chat opens with a prompt ready to go. Tell Dipper what to call the hub, which
   apps belong in it (in tab order) and which filters they should share:

   > Create a Weekly trading hub with our Orders, Returns and Paid marketing
   > apps. Share the date range and sales channel filters across all three tabs.

3. Review what Dipper proposes and confirm. Unlike an individual dashboard, a
   hub has no separate draft — saving makes it available right away to anyone
   who can already open its apps.

## Open, share and edit a hub

Open **Apps** and pick the hub under **Hubs** in the left rail to see its
description and its apps in tab order, then choose **Open hub**.

- **Shared filters carry across tabs.** Shared filters sit first in the filter
  bar and stay set as you switch tabs. If a filter doesn’t apply to one tab,
  Dipper shows a short note saying so. Each app’s own extra filters stay on that
  tab alone.
- **Sharing a hub link:** Open the hub’s **…** menu in the top bar and choose
  **Copy link**. The link keeps both the open tab and your current filters. You
  can also choose **Pin to Home** from the same menu, or **Open [app] on its
  own** when you want to edit an individual dashboard or open a spreadsheet tab.
- **Editing or removing a hub:** Choose **Edit hub** from the hub’s **…** menu
  (or ask Dipper in chat) to reorder tabs, add or remove apps, or change shared
  filters. Removing a hub deletes only the hub grouping — every app inside it
  stays untouched, and an editor can ask Dipper to restore a removed hub from
  its history later.

## How hub access works

A hub doesn’t have its own visibility setting or owner. Its access comes
straight from the apps inside it:

- Anyone who can open at least one live (non-archived) app in the hub sees the
  hub, with only the tabs they’re allowed to open.
- To share a tab with more people, [change that app’s visibility](share-an-app.md).
- To edit a dashboard’s charts or layout, open that app on its own page — hubs
  organize apps rather than editing them directly.

## Common questions

- **A colleague can’t see one of the tabs.** They don’t have access to that
  specific app. Open the app on its own and check its **Visibility…** settings.
- **A filter says it doesn’t apply to this tab.** That tab’s app doesn’t have a
  matching filter connected to the hub’s shared filter. Ask Dipper to map the
  filter to that tab, or leave it as is if that tab doesn’t need it.
- **You removed a hub by mistake.** Ask Dipper in chat to list the hub’s history
  and restore it — all the underlying apps are still there.
