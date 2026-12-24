---
title: Connect Dipper to Claude or ChatGPT
for: everyone
commands: [discover, query.run, app.list, app.get, dataset.run, command.list, command.describe, docs.search, docs.get]
---

# Connect Dipper to Claude or ChatGPT

If you already spend your day in Claude or ChatGPT, you can ask about your store
there. Connect Dipper once, and the chat app can look up your numbers and open
your dashboards. It uses the same metric definitions and the same access you
have when you sign in to Dipper, so the answers match.

**Who can do this:** You need three things: a Dipper account, a workspace that allows outside
connections, and a Claude or ChatGPT plan that supports custom connectors. Not
every plan does, and on some team plans only an owner can add one.

Before you connect, check that your company is comfortable with that service
handling the data you plan to ask about.

## Connect the chat app

You can sign in and approve the connection on a phone. Once connected, use
Dipper there in Claude or ChatGPT. For an agent on your own computer, such as Claude
Code, you can also [use the `dipper` command](terminal.md). To open the Dipper web app itself, use
a laptop or desktop.

1. Get your Dipper workspace address from your admin. It’s the address you use
   to sign in.
2. In Claude or ChatGPT, add a custom connector. The setting may be called
   a custom MCP connector. MCP is the standard these apps use to talk to tools
   like Dipper. For the connector’s address, use your workspace address followed
   by `/mcp`, for example `https://dipper.example/mcp`. In Claude, choose **OAuth** and
   **Claude's OAuth client (CIMD)**. Dipper doesn't use automatic registration (DCR).
   Claude needs to reach that address from its servers, not just from your browser.
3. Sign in to Dipper when asked. Dipper shows which app is connecting and what
   it can do as you. Read the summary, then choose:

   - **Allow reading only** (or **Allow**, if the app only asked to read) when
     you just want to ask questions and read apps. This is the right default for
     most people.
   - **Allow reading and changes** only if you want the chat app to make changes
     for you, such as editing a dashboard. If you see a separate data-stack option,
     choose **Allow reading and app changes** for this level of access.
   - **Allow reading, app changes, and data-stack changes** only if you’re a developer
     and want the app to manage your data stack and access settings. This also lets it
     query unmasked personal data in the warehouse.

4. Try it. In a chat with Dipper switched on, ask “Use Dipper to list the apps
   I can open.” Then ask for a number from one of them.

## Questions with several steps

Ask for work that takes several steps in one go, such as “Compare last month’s
sales by channel with the month before, and tell me which products drove the
change.” Where your workspace has code runs set up, the chat app can do this in one
script. Numbers it works out itself are analysis, not your official metrics, so
ask how it got them if they matter.

A script can change drafts if you allowed changes, but it can’t publish. Publishing
is always a separate step that your chat app can ask you about.

## What the chat app can see and do

Connecting doesn’t change your role in Dipper. The chat app can do what you can
do and no more.

Two things are worth knowing before you start. Whatever Dipper returns to the
chat app goes to that app’s AI provider, including customer details if you’re
allowed to see them. And if you allowed changes, the app can make them within
your access. For an editor, that includes publishing a draft.

## Troubleshooting

- **The app can read but can’t change anything.** You probably chose **Allow
  reading only**. Connect again and choose differently. You don’t need a new role.
- **You can’t find where to add a connector.** Your plan may not include custom
  connectors, or your team’s owner has to add it for everyone.
- **Something works in Dipper but not here.** Not every action is offered
  outside Dipper. Downloads are one example, since Claude and ChatGPT make their
  own files. Open Dipper for those.
- **You’re asked for a password or key for a data source.** Never paste one into
  any chat. Enter source keys only in Dipper’s own secure form.
