---
title: Use other services in chat
for: everyone
commands: [mcp.list, mcp.server.add, mcp.server.edit, mcp.server.remove, mcp.limit.set, mcp.choice.set]
---

# Use other services in chat

Dipper’s chat can look things up and act in services your team already uses,
such as Gorgias, Gmail or Shopify. Ask “Find the open tickets about late
deliveries” and Dipper reads them there, as you. Each service offers its tools
through an MCP server, a web address your workspace adds once. You decide which
tools run, which ask first and which never run.

**Who can do this:** Developers and admins add servers, save keys and set the
limits for everyone. Anyone can sign in to a server as themselves, use it in
chat and make its settings stricter for themselves.

This is for live answers and small actions. It doesn’t copy anything into your
warehouse, so for charts and numbers over time,
[connect the tool as a data source](connect-a-tool.md) instead. To use Dipper
from Claude or ChatGPT, see
[Connect Dipper to Claude or ChatGPT](external-chat.md).

## Add a server

1. Open **Settings → MCP servers**, or ask in chat: “Add the Gorgias MCP server.”
   Dipper asks you to confirm.
2. Pick a service Dipper knows: Shopify, Gorgias, Gmail, Google Drive, Google
   Calendar, Klaviyo, Slack, Notion, Linear, HubSpot or Stripe. For any other,
   enter its name and its `https` address, which the service’s own docs give.
   Under each service you see what it takes: some need only a sign-in, and
   others need an admin to set them up once first.
3. Say how people sign in: each person as themselves, one key everyone shares,
   or no sign-in. Dipper already knows this for the services above.
4. Check [what its tools may do](#choose-what-tools-may-do) before you tell
   your team.
5. Ask people to [sign in](#sign-in-and-out-as-yourself).

Everyone in the workspace can use a server you add. You can’t limit one to some
groups yet.

**Warning:** Add only servers you trust. Dipper believes a server when it says a
tool only reads, and doesn’t notice when a tool starts to do something else. If
you’re unsure about one, set all its tools to **Ask first** or **Never allow**.

## Set up Gorgias

Add Gorgias, then have each person sign in with their own Gorgias account.
There’s nothing to register. Dipper can do there only what that person’s role in
Gorgias allows. Some of its tools write to customers, and those ask first unless
you change it.

## Set up Gmail and other Google services

People sign in to Gmail on Google’s own page, with their own account. Before
that page opens for Dipper, Google wants an admin to register Dipper once, in
your own Google Cloud account. Nobody else has to do this, and Google Drive and
Google Calendar then use the same registration.

1. In Google Cloud, open the project your team’s Google sign-in to Dipper uses,
   if you have one. Any other project works too.
2. Turn on both the **Gmail API** and the **Gmail MCP API**.
3. On the project’s consent screen, add the two permissions Dipper asks for:
   `gmail.readonly` and `gmail.compose`. Set its audience to **Internal** if you
   can: then only people in your Google Workspace can sign in. The audience holds
   for the whole project, your Google sign-in to Dipper included, so if anyone
   outside your company signs in to Dipper with Google, such as an agency, use a
   separate project for this. In **Testing**, Google ends each sign-in to Gmail
   after seven days.
4. In Dipper, open **Settings → MCP servers**, select **Add server**, then
   **Gmail**. Copy the redirect address shown there, which ends in
   `/connect/mcp`.
5. In Google Cloud, create a new OAuth client of type **Web application**. Add
   the address you copied as an authorized redirect URI, and select **Use this
   client for an AI-powered agent**. Without that, Google refuses Dipper’s calls.
6. Back in Dipper, enter the client’s ID and add the server. The ID isn’t secret.
7. Save the client’s secret in **Settings → MCP servers**. Check the address it
   says the secret will go to: for Google, one that ends in `googleapis.com`.
   Never paste the secret in chat.

**Create a new client even if you already have one.** Google asks for one client
for people signing in to Dipper and another for AI agents, and Dipper refuses the
first one here.

To add **Google Drive** or **Google Calendar** later, turn on its API and its
MCP API in the same project and add the permissions Dipper shows. Then add it in
Dipper, which fills in the client and already has the secret. Each person signs
in to each service separately. If you replace or remove the secret for one, that
holds for all of them.

Dipper can search and read mail and write drafts. It can’t send mail: open the
draft in Gmail and send it yourself.

Slack and HubSpot also need you to register Dipper with them first. For Slack,
create an internal Slack app. For HubSpot, create an MCP connector in its
Development settings. Then add the client’s ID and secret in Dipper as above.

## Set up Shopify

Shopify opens its server to apps on request, and it’s still early access.
Shopify has to approve Dipper before anyone can sign in, so expect a refusal
until then. Your Dipper also needs a public `https` address, since Shopify reads
a page there to see who is asking. A Dipper that runs only on your own computer
or private network can’t use it.

## Use one shared key

Some services give you a key in place of a sign-in. Choose the shared key when
you add the server, then save the key in **Settings → MCP servers**. If the
service wants the key in a header of its own, enter that header’s name.

Everyone in the workspace, viewers included, then acts as one account in that
service, and the service can’t tell who did what. Use a key with as little
access as you can, and keep the tools that make changes on **Ask first** or
**Never allow**.

Nobody can read a saved key again. Settings shows only who saved it and when. To
replace it, save a new one.

## Choose what tools may do

A server’s tools come in two groups: those that **only read**, and those that
**can make changes**. A tool the server hasn’t marked counts as making changes.
Give each group one setting:

- **Always allow:** Dipper uses the tool without asking.
- **Ask first:** Dipper shows what it would send, and waits for your yes, every
  time.
- **Never allow:** Dipper can’t use the tool.

A new server starts with reading on **Always allow** and changes on
**Ask first**. In **Settings → MCP servers** you can:

- **Turn off everything that writes.** Set the tools that can make changes to
  **Never allow**. In chat, say “Turn off write tools in Gorgias.”
- **Ask before everything.** Set both groups to **Ask first**.
- **Treat one tool differently.** Give that tool its own setting. It counts
  instead of its group’s, until you put it back to the group’s.

These are the limits for everyone, and they apply straight away. The chat’s own
**Auto** and **Approve all** modes never skip a tool set to **Ask first**.

## Sign in and out as yourself

1. Open **Settings → MCP sign-ins** and sign in to the service.
2. The service’s own page opens. Check the account, and allow Dipper.
3. You come back to Dipper, signed in. Finish within ten minutes, or start again.

Dipper now acts there as you, with the access your account has. Nobody else can
use your sign-in. Dipper keeps it encrypted, and it never reaches the AI model.

Sign out on the same page. Dipper then forgets your sign-in. To end it at the
service too, remove Dipper from the apps in your account there. If you lose
access to Dipper, or the server is removed, Dipper forgets your sign-in as well.

## Make it stricter for yourself

In **Settings → MCP sign-ins** you can choose your own setting for each group and
for single tools. For example, have Dipper ask you before it reads your mail,
even though your workspace allows it. The stricter of the two always applies, so
you can’t loosen a limit your workspace set. To follow the workspace again,
select **Same as workspace** or **Same as group** beside the setting.

## Use tools in a routine

The same settings hold when a [routine](routines.md) runs while you’re away. A
tool set to **Always allow** runs without asking. One set to **Ask first** puts a
question in the routine’s conversation and waits for you, every time. If a
routine only needs to look things up, leave reading on **Always allow**.

## What the service and the AI model see

What Dipper sends a tool goes to that service, and what the tool answers goes to
the AI model. If you don’t have the `pii` scope, Dipper hides email addresses and
phone numbers in the answers, but not names or what people wrote. Answers stay in
your conversation like any other result.

## Troubleshooting

- **Dipper asks you to sign in again.** The service ended your sign-in, or an
  admin changed the server’s address. Sign in again in **Settings → MCP sign-ins**.
- **Dipper says an admin has to register it first.** The service needs a client
  ID and a secret, as Google does. An admin adds both in **Settings → MCP servers**.
- **The service didn’t take the shared key.** Ask an admin to save a new one.
- **A tool may never run.** Your workspace or your own settings turned it off.
  Check your own first.
- **The service refused.** Your account there may not be allowed to do it. Ask
  whoever manages that service.
- **Dipper got no answer.** It waits up to a minute and doesn’t try again by
  itself, since a change may have gone through. Check in the service first.
- **The answer was cut.** Dipper reads up to 30,000 characters, and fewer
  in some languages. Ask for
  less, such as one week or one customer.
- **Dipper can’t reach any MCP server.** Its outbound proxy isn’t set up or isn’t
  running. Tell whoever hosts your Dipper.
