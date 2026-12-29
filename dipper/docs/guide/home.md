---
title: Arrange your Home
for: everyone
commands: [home.layout.get, home.layout.edit, home.starter.set, home.widget.list, home.widget.get, home.attention.list, home.steps.get, home.metric.list, home.metric.run, home.mirror.refresh, home.set, pin.list, pin.add, pin.remove, app.recent, view.open]
---

# Arrange your Home

Home is the page you land on when you sign in. Keep your daily numbers, charts,
[apps](use-an-app.md) and [hubs](hubs.md) together here. You can open a report,
check a change and come back to the same spot.

Everyone can arrange their own Home in a workspace that saves personal
settings. If you already saved pins, numbers or dates, you’ll find them on
your desktop. An admin can set the starting layout for the team.

If you’re new, start with the list on Home. It names a few things to do next,
each with a button that starts it, and ticks them off as you do them.

## Choose numbers and dates

1. Choose **Add** → **Metrics** to add up to eight live numbers. Each number shows its change from the period you compare with.
2. Open **Dates** at the bottom. It is the same date filter apps have. Choose a rule, such as **In the
   last**, **In the current (so far)** or **Between**, and what to **Compare to**. The exact days show
   under the rule. **No comparison** and rules with no earlier period, such as **All dates**, show each
   number without a change.
3. Select **Save**. Your choice stays until you change it, and a rule such as the current month moves with the calendar.
   **Use default** restores the last seven completed days without changing
   your metrics or their positions.
4. Select a number’s title to [check what the metric counts](metrics.md).
   With chat on, choose **Why?** on the widget to ask about the change.

**As of** tells you how current the numbers are. An admin or developer can use
the refresh button beside it when the workspace has a Home mirror.

## Add and arrange shortcuts and widgets

- Choose **Add** and type to search widgets, apps, metrics, charts and skills
  together. Press **Enter** to add the best match. Select an item to place it
  in an open spot or drag it where you want it. Under **Metrics**, a
  **Live number** shows the value, and its title opens the definition.
  Find **Recent apps** under **Widgets** to see apps and hubs you’ve opened
  lately.
- A shortcut to an app or hub is a pin. You can also choose **Pin to Home**
  from its **…** menu. **Rename on Home** changes just that shortcut.
  Removing its last copy unpins it. **Unpin from Home** in the app removes
  all copies, including ones inside folders.
- Choose **Link** under **Widgets** to save an HTTPS address, or paste the
  address into Add’s search box. It opens in a new tab.
  Choose **Home note** under **Widgets** for a private reminder. Click outside
  the note to save it or press **Escape** to discard what you just typed.
- Drag one shortcut onto another to make a folder. Open the folder to drag
  a shortcut back out. The **…** menu also offers **Move to folder** and
  **Move out of folder**.
- Drag a widget by its background and resize it from the bottom right.
  With an item focused, press **Alt** and an arrow key to move it. Hold
  **Shift** too to resize it. On a Mac, use **Option** for **Alt**.
  Widen a narrow window to rearrange the grid. Scrolling through the folded
  layout leaves your saved positions alone.
- Open **Home settings** to pick one of nine wallpapers and a time of day, or select
  **Tidy up** to close gaps. **Start over** replaces your whole layout,
  including Home notes, pins and filters, with the current starting layout.

## Ask Dipper or use your terminal

You can customize your homepage without dragging anything. With chat on, say what you want,
such as “Put net revenue top left and the sales chart beside it” or “Remove Getting started and use the
pond wallpaper”. In [Manual](chat-settings.md), Dipper shows what it will change and asks first.
In Auto, it can make a change you clearly asked for straight away.

[From your terminal](terminal.md), read your Home for its version and the ID of each item:

```sh
dipper home.layout.get
```

Then send your changes together. This puts the ask box in the top left corner of
the grid, which has 12 columns and 6 rows counted from 0:

```sh
dipper home.layout.edit '{"version":0,"changes":[{"op":"place","items":[{"id":"ask","x":0,"y":0}]}]}'
```

`dipper home.layout.edit --help` lists every change you can make and the sizes each widget can
have. `dipper home.widget.list` finds the charts you can add. If your Home changed since you read
it, Dipper refuses the edit so nothing is overwritten.

## Open an app and filter a chart

Select an app or hub to open it in a window. Drag the title to move it and
the edges to resize it. Home remembers where you left it. **Full screen**
opens the page with your filters and the numbers already loaded. Use it to
edit a spreadsheet. Press
**Escape** to close the window.

Choose **Add** and look under **Charts** to bring a published component onto Home. Select its
title to open the app with the widget’s filters. A chart with one adjustable
date range follows **Dates**. **App filters** appears when widgets have other
compatible inputs. For example, choosing a sales channel can narrow two sales
charts while the number widgets still show all channels. Each filter says
which widgets it leaves alone.

Use **Widget filters** on one chart to give it a different value. Select
**Clear widget overrides** to follow Home again. Your choices leave the
published app unchanged.

## Catch up and ask questions

The bell lists work waiting in apps, including
ones you haven’t pinned. Select a count to open the app. An editor can
[set up a badge](build-an-app.md#show-work-waiting-on-home).

When a long task you started in chat is still open, the bar at the bottom says how
many are **in progress**. Select it to see how far each one is, then choose **Continue in
chat** to pick one up in a new conversation. To keep the list in view, add **In progress**
under **Widgets**.

With chat on, type **@** in the ask box to mention something. In
**Conversations**, bold titles mark unread replies. An hourglass means the
answer is still running. Drag a conversation out or select its **+** to keep
it. A skill shortcut runs in chat and asks for any details it needs.

## See your next steps

**Getting started** lists what to do next. Admins and developers see what is
left to set up in the workspace, and whom to ask for the steps they can’t do.
Everyone else sees their own first steps. A step is ticked once it’s done, and
after the last one Dipper says you’re all done, and you can delete the widget.

If you’d rather not see the steps on Home, remove the widget. What’s new in Dipper
arrives in your [Inbox](inbox.md). **Help** in the menu under your picture has your
steps and what was added in the last 30 days, with the docs, your AI use this month and whom to ask about
your access.

## Set the starting layout for your team

As an admin, arrange your own Home and select **Home settings → Set team
starting layout**. Review the confirmation before saving. The copy includes
shortcut names, folders, widgets and wallpaper. Home notes, links, conversations,
personal skills, filter values and window positions stay private.

People starting fresh see what they have access to. Existing personal
layouts stay in place. Anyone can choose **Start over** to take the current
team layout.

## Troubleshooting

- **A metric is missing.** A live number needs a date for comparisons. Target
  metrics can’t be live numbers either. Find them on the
  [Metrics page](metrics.md).
- **An item disappeared.** It may have been archived or your access may have
  changed. [Check your access](access.md) with an admin.
- **You can’t save changes.** Without a database, Home shows available apps
  and the workspace’s numbers. Personal layout controls are unavailable.
- **Home changed elsewhere.** Reload it to see the latest arrangement before
  trying your change again.
