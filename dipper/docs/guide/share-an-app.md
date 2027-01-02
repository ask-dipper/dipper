---
title: Share a dashboard
for: everyone
commands: [app.get, app.set, hub.get, view.open, export.app, export.dataset]
---

# Share a dashboard

There are two ways to show someone a dashboard, and they do different jobs.

- A **link** opens the live app with the filters you set. The numbers keep
  updating. Use it for colleagues who work in Dipper.
- A **download** is a fixed copy of what you could see at that moment. Use it for
  a board pack, an email to a supplier or anyone without a Dipper account.

**Who can do this:** Anyone who can open an app can copy its link or download it. Changing who can
open the app takes an editor who can edit it, or an admin.

## Send a link

1. Open the published app. Set the dates and filters you want the other person
   to see.
2. Open the **…** menu beside the app’s title and choose **Copy link**. On a hub,
   use the hub’s menu instead. Its link also keeps the open tab and the filters
   the tabs share.
3. Make sure the person can open it — a link never grants access on its own. If
   you can change access, choose **Share…** in the same menu:

   - **Restricted** shows the app only to the groups you select, plus its owner
     and admins. New apps start here with no groups, so only you and admins see
     them until you add a group.
   - **Workspace** opens the app to everyone who can sign in.
   - **People** adds someone by name, beside either. Choose **Can view**, **Can
     comment** or **Can edit**. Someone who can edit may change and publish this
     app even if they’re a viewer everywhere else, but can’t rename, share or
     archive it. Comments are on slide decks only.

## Send a fixed copy

Choose the **Export** (download) icon beside the filters and pick **Download
PNG** or **Download PDF** for the whole app. To export a single chart, open
its **…** menu and choose **Export CSV** for the underlying rows or **Export
PNG** for the image. In chat, open an answer’s **…** menu and choose
**Download CSV** or **Download PNG**.

A PDF or PNG can’t scroll, so its tables grow to show up to 200 rows between them.
A longer table says how many rows it leaves out. Download its CSV for the rest.

## Before you share

A sharing change applies straight away. It doesn’t wait for a draft to be
published.

A downloaded file leaves Dipper. Anyone who has a copy can read it, even if you
restrict the app later. Check a download for customer details before you send it.

## Troubleshooting

- **Your colleague can’t open the link.** They aren’t in a group the app is
  shared with, or named on it, or they haven’t been [added to the workspace](access.md#add-a-colleague).
- **They can open the app but a number is hidden.** Opening an app and seeing
  sensitive data are separate permissions. Sharing more widely won’t reveal
  a protected value. An admin needs to [check their data access](access.md).
- **They see an older version.** Your changes may still be in a draft.
  [Publish it](build-an-app.md) first.
- **There’s no Share option.** You can’t change who sees this app. Ask its
  owner or an admin.
