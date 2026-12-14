---
title: Find and save work in Discover
for: everyone
commands: [catalogue.list, catalogue.get, catalogue.save, request.preview, request.send, request.get, request.fulfil, request.cancel, connector.get]
---

# Find and save work in Discover

Before you build something, check whether it already exists. Discover is the
catalog of things you can reuse in your workspace: dashboard templates, saved
questions, skills, example alerts and the tools your data comes from.

It has two views: **Explore** is the catalog, and **Library** is your own shelf
— what you’ve made, started or saved for later, plus anything colleagues have
shared with you. You’ll also find the **Context** button beside the search bar
for opening your workspace’s [Context notes](context.md).

**Who can do this:** Everyone can browse and bookmark the items they have access to. Using an item
can need more: starting a dashboard takes an editor, and connecting a source
takes a developer. [Understand roles and access](access.md) explains which is which.

## Browse and bookmark

1. Open **Discover** from the top bar. Choose a category, or search for a word
   you’d expect in a title or description, such as “inventory.”
2. Open an item to read what it does and what it needs. If you might want it
   later, choose **Save for later**.
3. To find it again, open **Library → Saved for later**. Choosing **Saved** on
   the item removes the bookmark.

Bookmarks are private. Saving an item doesn’t copy it or give anyone access to
it, and removing a bookmark leaves the original alone. Requests stay in Library.

## Choose a starting point

Each kind of item has its own guide:

- [Use an app template](app-templates.md) for a dashboard layout.
- [Start a collection](collections.md) for a checklist that sets up several
  related things together.
- [Save a question](questions.md) so anyone can ask it again on current data.
- [Write a skill](skills.md) for a method your team repeats.
- [Try a routine or alert](examples.md) once before you schedule it.
- Open **Context templates** to start a [note](context.md) with a built-in structure.
- Open **Data models** to explore a ready-made set of metrics, such as
  [Shopify sales](shopify-sales.md).

## Check a connector

A connector links Dipper to one of your tools, such as Shopify or Klaviyo. Open
**Connectors** to see tools with sources turned on first, with the rest grouped
by key status. The counts show how many sources are on — not whether the last
run succeeded — and a saved key doesn’t mean Dipper has tested it yet. Select a
connector to see what it loads, how often it can refresh, whether its access key
is set and which data models or tables read each source. Where the history is
available, Dipper also shows who turned it on.

**Nothing reads it** means no report or table in Dipper depends on that source
yet. It says nothing about whether loads are working. For that, check
[Data health](runs-and-the-queue.md).

Developers can go further from here: [connect a tool](connect-a-tool.md),
[build a connector](build-a-connector.md) or [turn off a source](remove-a-source.md).

## Request developer help

Sometimes the thing you want needs data your workspace doesn’t have yet. When
an item says a source or model is missing, choose **Request developer help**.

1. Check what you’re asking for and who will see the request, then send it.
2. Track it in **Library**. You can cancel it while it’s pending.
3. A developer picks it up under **For review** and records what’s ready.
4. When they have, try the result yourself. A reply from the developer doesn’t
   mean it does what you needed.

Dipper doesn’t email anyone about a request. If it’s urgent, tell a developer
it’s there.

## Troubleshooting

- **A saved item disappeared.** Check your Library filters first. If it’s still
  missing, your access to it may have changed. Ask its owner.
- **Nobody answers your request.** Your workspace may not have a developer. Ask
  an admin to add one. If the developer who was reviewing it has left, reopen
  the request and check who will receive it now.
