---
title: Create and publish a dashboard
for: everyone
commands: [app.list, app.get, app.create, app.add_answer, app.edit, app.check, app.draft.get, app.draft.undo, app.publish, app.discard, app.history]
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

2. Open the answer’s **…** menu and choose **Add to app**. Pick an existing app,
   or type a title for a new one, such as *Weekly sales*, and choose **Create**.
   The app opens as a draft with your new chart highlighted.
3. Build it out by asking. Dipper edits the draft while you watch:

   > Add a date filter that changes this chart, and add a total for the same dates.

   Change the filter and check that both the chart and the total follow it. To
   move or resize a chart by hand, or to rename a title, choose **Edit**, make
   your change and choose **Done**.
4. Choose **Review**. You see every change since the last publish, with who made
   it. Other editors work in the same draft, so the list can include their
   changes too. Undo anything that shouldn’t go out.
5. Choose **Publish**. The button says how many changes it sends. Viewers now
   see the new version.
6. [Check who can open the app](share-an-app.md). A new app is visible only to
   you and your workspace’s admins until you share it.

Starting without a chart? [Use an app template](app-templates.md), or choose
**Apps → New app** and describe the dashboard you want in chat.

## How drafts and publishing work

Each app has one shared draft. Viewers keep seeing the last published version
until someone publishes. Publishing sends the whole draft, including other
editors’ changes, which is why Review is worth a careful read.

Publishing doesn’t change who can open the app.

## Troubleshooting

- **No Add to app?** Check [your role](access.md). Some charts can’t be added:
  one drawn from an analysis or from earlier results stays in chat. Ask for
  a chart of a defined metric instead.
- **Publish is unavailable.** Read the problems listed in **Review** and fix
  them, or ask Dipper to. If someone changed the draft while you were reading
  it, Review shows the new version. Check it and publish again.
- **A warning says the app changed outside Dipper.** Publishing replaces those
  outside changes with your draft. Check with whoever made them first.
- **You want to start over.** Choose **Discard draft** in Review. This drops
  every unpublished change, including other editors’.
