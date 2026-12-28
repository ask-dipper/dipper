---
title: Understand roles and access
for: everyone
commands: [app.list, app.get, metric.list, access.list, access.edit, access.person.invite, view.open]
---

# Understand roles and access

When you can’t do something in Dipper, the cause is nearly always one of three
things: you can’t open the app, you can’t see a particular number, or you can’t
make a change. Each has a different fix, and knowing which one you’ve hit saves
a round of messages with your admin.

Anyone can check their own role and groups under **Settings → Profile**. Admins
manage people, groups and scopes in [Settings](workspace-settings.md); developers
can also manage them in chat, though only an admin can grant or remove the
admin setting or change another admin, and nobody can change or remove
themselves.

![Groups decide which apps you can open, scopes decide which sensitive values appear inside them, and your role decides what you can change. Admin sits separately on top of any role.](diagram:access-gates)

## Can I open the app?

Apps are shared with **groups**, such as *Finance* or *Marketing*. If a colleague
can open an app and you can’t, you’re probably not in one of its groups. Check
that you signed in with your work email address, then ask the app’s owner which
groups it’s shared with. On a hub, you see only the tabs you can open.

## Can I see the number?

Opening an app doesn’t mean you see everything on it. Sensitive values, such as
a customer’s email address or your margins, are protected by a **scope**:
a permission to see one kind of sensitive data. Without it, the value shows as
**Restricted** or **[hidden]**.

If you need the value, tell your admin which app and which field. Don’t send
them a customer’s record as an example.

## Can I change it?

That depends on your role. Each role includes everything the one before it can do.

- **Viewers** read apps, change filters, ask questions and set their own
  routines and alerts.
- **Editors** also build and publish dashboards. An owner can lock an app so
  only they and admins can edit it.
- **Developers** also connect tools, load data and define metrics.

**Admin** is an extra setting on top of a role, not a fourth role. An admin
decides who uses Dipper and what they see. Being an admin doesn’t let you
build data, so a viewer can be an admin.

## Let an analyst query the warehouse

Some people are at home in SQL but shouldn’t change your sources, models or
metrics. Give them the **Editor** role and the **warehouse** scope. They can
then ask Dipper to run SQL on any table, look through models and raw tables on
the [Data page](browse-data.md), and build notebooks to share. They can also ask
Dipper to draft a metric. The draft shows on the **Metrics** page, where a
developer checks it and publishes it. Developers can already do all of this.

The scope covers every table Dipper can read. That includes customer details,
and numbers your metrics hide from some groups, such as margin. It can’t be
limited to certain tables, so give it only to people who may see all of that.

## Add a colleague

As an admin, open **Settings → People**. Enter the person’s email address,
choose a role and select **Add and invite**. If you’d rather add someone quietly
without emailing them, uncheck **Email them that they can sign in** (the button
switches to **Add person**). If your workspace doesn’t send email invitations,
the button always says **Add person**, and you’ll need to send them the
workspace address yourself. Either way, they [sign in](sign-in.md) with that
email address.

Then give them their groups, and scopes if they need any. Check what a group
includes before you add someone to it, because a group can carry scopes.

Changes in **People** save as you make them and apply the next time the person
loads a page. Give people the access their job needs and no more. To create,
rename or remove groups and scopes — or update several people at once — see
[Manage workspace settings](workspace-settings.md).

Sending someone a link to an app never changes what they’re allowed to see.

## Troubleshooting

- **An app is still missing after you were added to a group.** Ask its owner to
  check the app’s [visibility](share-an-app.md).
- **You can do something in Dipper but not from Claude or ChatGPT.** That’s
  about the connection, not your role. [Check what the connection allows](external-chat.md).
- **You don’t know who your admin is.** Ask whoever invited you to Dipper.
