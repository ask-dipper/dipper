---
title: Create and publish a dashboard
for: everyone
commands: [app.list, app.get, app.create, app.copy, app.folder.rename, app.add_answer, app.edit, app.summary, app.check, app.draft.get, app.draft.undo, app.publish, app.discard, app.history, app.restore_version, app.set, app.remove]
---

# Create and publish a dashboard

A dashboard saves you from asking the same question every week. Build one from
a chart you already have in chat, add the filters your team needs, and publish it
when it’s ready. In Dipper, a dashboard is one kind of **app**, so you’ll see
both words.

You build in a **draft**. Nobody else sees your changes until you publish, so
you can experiment freely.

**Who can do this:** Editors and developers can create apps. To change an app someone else made, you
also need to be able to open it. If its owner has locked it, only the owner and
admins can edit it.

## Build a dashboard from a chart

1. [Ask a question](ask-a-question.md) that gives you a chart worth keeping.
   For example:

   > Show daily orders for the last four complete weeks as a line chart.

2. Open the answer’s **…** menu and choose **Add to app…**. Pick an existing
   app, or enter a title for a new one (such as *Weekly sales*) and choose
   **Create**. Your new dashboard opens as a draft — you’ll see a **Draft** mark
   beside its title, with your chart highlighted on the page.
3. Build it out by asking in chat. Dipper updates the draft while you watch:

   > Add a date filter that changes this chart, and add a total for the same dates.

   Try changing the filter to make sure both the chart and the total respond. To
   move or resize a chart by hand, or tweak a title, choose **Edit**, make your
   change and choose **Done**.
4. Choose **Review** at the top of the page. You’ll see every change made since
   the last publish and who made it. Because editors share one draft per app,
   the list can include colleagues’ edits too — undo anything that shouldn’t go
   live yet.
5. Choose **Publish**. The button shows how many changes are going out, and
   viewers immediately see the new version.
6. [Check who can open the app](share-an-app.md). A brand-new app is visible
   only to you and your workspace’s admins until you share it.

Starting without a chart? Choose **Apps → New app** and describe what you want,
or choose **Dashboard** to start blank.

## Start from a template

1. Choose **Apps → New app**. The templates are under **Start from a template**.
2. Open one to see what it looks like. The picture uses sample data.
3. Choose **Use template**. Dipper asks a question or two in chat, finds your
   data, then builds a draft. If your workspace lacks something the template
   needs, Dipper tells you.
4. Change anything by asking, then review and publish as you would any app.

## Add a dynamic summary

Choose **Edit**, then the **+** between dashboard rows and **Dynamic summary**.
Or ask Dipper, “Add a weekly summary above the sales charts. Compare revenue and
orders with the previous period and flag one change I should investigate.”

1. Write a prompt. Give a length or format if you have one in mind, such as
   “two short paragraphs with the main numbers in bold.”
2. Choose **Entire app**, **This section** or **Selected components**. The list
   comes from the dashboard’s data cards, not notes or other summaries. Dipper
   uses their figures, including comparisons. You can also include up to three
   screenshots to help an AI model that reads images see patterns. Dipper uses
   data alone if it can’t take screenshots, the model reads only text, or
   the viewer doesn’t have permission to see customer contact details.
3. Choose **When data changes**, **At intervals**, **Daily**, **Weekly** or
   **Manual only**. For example, choose every two days at 08:00 or Fridays at
   15:30. Times follow the workspace clock. For each filter, follow the app
   or choose a fixed value.
4. Choose **Apply and refresh** to preview the text. Review and publish the
   draft as usual. Refreshing the text doesn’t change the draft.

Dipper sends the prompt, a sample of the selected data and any included
screenshots to the workspace’s fast AI model. Generation counts toward the
monthly AI limit. Don’t put private values in the prompt: anyone who can open
the app can read its settings.

## Show work waiting on Home

A published dashboard can report one count on [Home](home.md). For example,
an inventory dashboard might show how many products need restocking.

1. Choose a number that returns one whole count of zero or more at the app’s
   default filters. Each person sees the count their access allows.
2. In **Edit**, open that number’s options. Under **Display**, enter a short
   **Home badge** label such as “SKUs running low”.
3. Publish the draft. Home shows a positive count on the app’s shortcut and
   in the list behind the bell. A count of zero clears the badge. If the
   app can’t supply a count, Home says it couldn’t check the app.

The count uses the app’s defaults even when someone changes filters on
Home. Clear the badge label and publish again to stop reporting it.

## How drafts and publishing work

![Editors work together in a shared draft while viewers see the published app. Review checks every change before Publish makes it live, and restoring an older version from History loads back into the draft.](diagram:draft-lifecycle)

Each app has one shared draft. Viewers keep seeing the last published version
until someone publishes. Publishing sends the whole draft, including other
editors’ changes, which is why Review is worth a careful read.

Before publishing, ask Dipper to check a number in the draft. For example:
“Compare the Orders card with all regions for last week and the week before.”
Dipper checks the card’s unrounded values against a separate calculation with
the same dates and filters. It can report a difference or tell you what it
couldn’t check without publishing the draft.

A chart can use a metric or cube change that nobody has published yet. When
that’s all your draft is waiting for and you may publish it, Review names the
change and its button reads **Publish together**. Both go live at once, or
neither does. If you can’t publish it, ask a developer to.

Publishing doesn’t change who can open the app. If you have several related
dashboards — such as orders, returns and marketing — you can also
[group them into a hub](hubs.md) with shared filters.

## Say how an app must be changed

Some apps have rules worth keeping, such as “Keep this dashboard to six cards” or “Show money
without cents.” Write them down once, and Dipper reads them before it first changes the app in
a chat.

1. Open the app’s **…** menu and choose **Instructions…**, or tell Dipper the rule in chat.
2. Write the rules in your own words and save them. They join the app’s draft, so publish it
   for them to count. A spreadsheet saves them at once.

Everyone who can open the app can read its instructions. Admins and developers can also write
[instructions for every app](workspace-settings.md#change-the-workspaces-defaults). Where the
two disagree, the app’s own win.

## Keep related apps in a folder

Folders keep the **Apps** page tidy, and everyone sees the same ones. Open an
app’s **…** menu, choose **Move to folder…**, then pick a folder or name a new one.

A folder doesn’t change who can open anything. People see only the apps in it that
are shared with them, and don’t see the folder at all if that’s none. To rename a folder for
everyone, open the **…** menu beside it and choose **Rename folder…**. When the last
app leaves a folder, the folder goes too.

For a report you repeat, such as a monthly business review, put the first one in a
folder and ask Dipper for the next:

> Copy the October business review for November.

The copy starts as a draft in the same folder. It’s visible only to you and admins
until you publish and [share it](share-an-app.md).

## History, locking and archiving

Open the app’s **…** menu to manage a published dashboard over time:

- **Restore an older version:** Choose **History…** (available on dashboards,
  not spreadsheets) to see every published change with who made it. Restoring a
  version loads it into the app’s draft rather than publishing it straight away,
  so you can review it first — and it keeps the app’s current owner, lock and
  sharing settings. If the draft already has unpublished changes, Dipper asks
  whether to discard them first.
- **Lock an app:** The app’s owner or an admin can choose **Lock…** to stop
  other editors from editing, publishing or archiving a key dashboard (choose
  **Unlock…** to reopen it).
- **Archive or delete:** Choose **Archive…** to hide a dashboard without losing
  it — editors can bring it back anytime from **Apps → Archived → Restore**.
  Choose **Delete app…** only to remove it permanently; Dipper blocks deletion
  while a draft is open or a hub includes the app.
- **Delete an app you never published:** On **Apps**, open its **…** menu and
  choose **Delete draft…**. You don’t need to publish it first. The draft is the
  only copy, so this can’t be undone. Pins, settings and archiving come once the
  app is published.

## Troubleshooting

- **No Add to app?** Check [your role](access.md). Some charts can’t be added:
  one drawn from a calculation or from earlier results stays in chat. Ask for
  a chart of a defined metric instead, or [save the calculation as a
  function](investigate-a-change.md#turning-a-finding-into-a-dashboard-chart) and ask Dipper
  to add that to the app.
- **Publish is unavailable.** Read the problems listed in **Review** and fix
  them, or ask Dipper to. If someone changed the draft while you were reading
  it, Review shows the new version. Check it and publish again.
- **A warning says the app changed outside Dipper.** Publishing replaces those
  outside changes with your draft. Check with whoever made them first.
- **You want to start over.** Choose **Discard draft…** in Review, then confirm
  with **Discard**. This drops every unpublished change, including other editors’.
