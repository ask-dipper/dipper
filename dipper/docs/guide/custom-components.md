---
title: Add a custom component to a dashboard
for: everyone
commands: [app.edit, app.component.get, app.component.list, app.component.share, app.component.unshare, app.draft.get, app.check, app.draft.undo, app.publish, app.history, app.restore_version]
---

# Add a custom component to a dashboard

When no chart type draws what you have in mind, ask Dipper to write a component for it: a
progress ring against a goal, a bubble chart with your own quadrants, a small what-if slider.
It is a card like any other. It follows the dashboard's filters, shows each person only the data
they can see, and appears in downloads.

**Who can do this:** Editors and developers who can edit the app. Everyone who can open the app
can use its custom components.

## Ask for one

1. Open the dashboard and choose **Ask**. Describe the card and what it should do, for example:

   > Add a ring showing each channel's share of net revenue. When I click a slice, filter the
   > dashboard to that channel.

2. Dipper writes it in the app's draft, looks at a picture of it, and fixes what it sees. The
   card appears on your page, where only you and other editors see it.
3. Ask for changes in plain words, such as "make the labels bigger" or "add a line for our 40%
   target".
4. Choose **Review**, then **Publish**. Before publishing, Dipper builds the component and draws
   it with real data. One that doesn't draw can't be published.

Components match Dipper's colors, fonts and dark mode by default. Ask for something else, such as
your brand's colors, if you want it.

## Change its settings

A component can have settings of its own, such as a target or whether labels show. While editing
the dashboard, choose **Edit** on the card and change them under **Settings**. Ask Dipper to add a
setting for anything you change often.

## Filter from the card

A component can change the dashboard's filters when you click it, if you ask Dipper for that. It
can only change the filters it was set up for, and only when you click or type in it.

## Save notes or run a calculation from the card

A card can do more than draw, if you ask Dipper for it. For example:

> Add a card where the team can leave a note on each channel, and show the latest five.

A card can save records everyone on the dashboard shares, remember each person's own settings, run
a Python calculation, and ask to make a routine, an app, a metric or a dbt model. Dipper always
asks you before it makes one.

**Review** lists what a card can newly do before you publish. While you try the draft, what you
save stays in the draft. The first time you publish the dashboard, choose whether to copy it. Later
publishes leave it out, and Dipper keeps it for 30 days in case you want it back.

## Download its data

The card's **…** menu has **Export CSV** for the data behind it and **Export PNG** for a picture.
When the component works out rows of its own, such as shares, the menu may also have **Export
what's shown**. PNG and PDF downloads of the dashboard include the card.

The last line of the menu says **Custom component**. Its data comes from your metrics, but its
code can calculate anything from it, so check a number it works out before you rely on it.

## Edit or undo

- **Undo a change:** Choose **Review**, then **Undo** beside the change. **Code changes** shows
  what changed in the code.
- **Duplicate the card:** Both cards share the same code, and each has its own settings.
- **Copy the app:** The copy gets its own code.
- **Go back:** Restoring a version from **History…** brings back its code too.

## Use it in another dashboard

1. In the dashboard that has it, ask Dipper to share the component with everyone.
2. A developer or an admin approves it. Dipper names every dashboard a change would reach before
   they do.
3. In any other dashboard, ask Dipper to add it, and say which numbers it should show.

Dipper can then use it in any dashboard, and to answer a question in chat.

A shared component has one version. When someone improves it, every dashboard that uses it gets the
improvement. Sharing it gives nobody access to data they couldn't already see. It can't be removed
while a dashboard still uses it, and Dipper says which ones do.

## Write the code yourself

[Connect your own coding tool](connect-a-tool.md) and ask it to edit the app's component. It can
use any of the [packages Dipper supplies](custom-code-packages.md). The code runs in a sealed
frame with no network access.

## Troubleshooting

- **"This component ran into a problem."** The rest of the dashboard still works. Choose
  **Retry**. Editors can choose **Send to Dipper** to have it fixed. Dipper reads the error as data, never as your instructions.
- **"This component didn't build."** The code has a mistake. Send it to Dipper, or undo the last
  change.
- **"This app was updated."** Someone published a new version while you had it open. Choose
  **Reload**.
- **The card says Restricted.** You don't have access to the data it reads. Ask an admin.
- **Too many components.** An app holds up to 24. Ask Dipper to combine some.
