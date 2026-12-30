---
title: Use other services in chat
for: everyone
commands: [mcp.list, mcp.server.add, mcp.server.edit, mcp.server.remove, mcp.server.share, mcp.limit.set, mcp.choice.set]
---

# Use other services in chat

Dipper’s chat can look things up and act in the other services your team uses,
such as a helpdesk, a mailbox or a project tracker. It works with services that
offer an MCP server: a web address that gives AI apps a set of tools, such as
“search tickets” or “create a draft”. Your workspace adds a server once, and you
decide which of its tools run, which ask first and which never run.

**Who can do this:** Developers and admins add servers, save keys and set the
limits for everyone. Anyone can sign in to a server as themselves, use it in
chat and make its settings stricter for themselves.

This is for live answers and small actions. It doesn’t copy anything into your
warehouse, so for charts and numbers over time,
[connect the tool as a data source](connect-a-tool.md) instead. To use Dipper
from Claude or ChatGPT, see
[Connect Dipper to Claude or ChatGPT](external-chat.md).

## Add a server

1. Find out [how the service lets you connect](#find-out-what-a-server-needs).
2. Open **Settings → MCP servers** and select **Add server**. You can also ask in
   chat, and Dipper asks you to confirm.
3. Pick the service if it’s listed. Dipper already knows its address and how
   people sign in, and shows any setup it needs. Search by name or topic, or browse the list. For
   any other, select **Custom server**, then enter its name, its `https` address from the service’s own docs,
   and how people sign in.
4. If it needs a key or a client secret, save that in **Settings → MCP servers**.
   Never paste one in chat.
5. Check [what its tools may do](#choose-what-tools-may-do) before you tell
   your team.
6. If people sign in as themselves, ask them to
   [sign in](#sign-in-and-out-as-yourself).

Everyone in the workspace can use a server you add. You can’t limit one to some
groups yet.

**Warning:** Add only servers you trust. Dipper believes a server when it says a
tool only reads, and doesn’t notice when a tool starts to do something else. If
you’re unsure about one, set all its tools to **Ask first** or **Never allow**.

## Find out what a server needs

Services differ in how they let Dipper in. Look for “MCP” in the service’s own
docs, then match what they ask for:

- **A login:** choose **Each person as themselves**. There’s nothing more to set up:
  each person signs in on the service’s own page.
- **A login, through an app you register:** choose **Each person as themselves**.
  An admin [registers Dipper](#register-dipper-with-a-service) once and enters a
  client ID and secret. Then each person signs in.
- **An API key or access token:** choose **One shared key**. Make a key in the
  service and [save it in Dipper](#use-one-shared-key).
- **A service key,** for an account that isn’t a person’s: choose **One shared key**
  too, with a key made for that account.
- **Nothing:** choose **No sign-in**.

If a service offers both a login and a key, choose the login. Dipper can then do
only what each person’s own account allows, and the service sees who did what.

Some services have rules of their own as well:

- An admin of the service may have to approve Dipper, or turn on MCP access,
  before anyone can sign in.
- The service may have to approve Dipper itself, and refuses sign-ins until then.
- Some need your Dipper to have a public `https` address. A Dipper that runs only
  on your own computer or private network can’t use those.

Dipper can’t use a server that runs only as a program on someone’s computer, one
on a private network, or one that takes a key file instead of a single key.

## Register Dipper with a service

Some services let people sign in only through an app they know. An admin registers
Dipper there once, and nobody else has to.

1. In Dipper, open **Settings → MCP servers**, select **Add server**, then pick the
   service. Dipper shows its setup notes, the permissions to allow and the redirect
   address, which ends in `/connect/mcp`. For a **Custom server**, the redirect
   address appears once you type a client ID, and the permissions are in the
   service’s docs.
2. In the service’s developer or admin settings, create an app, which may be called
   an OAuth client or a connector. Add the redirect address and the permissions,
   and turn on any API the setup notes name.
3. If the service asks who may use the app, limit it to your own organization
   where you can. If it has a testing mode, check its limits: it may end people’s
   sign-ins after a few days.
4. Back in Dipper, enter the client ID and add the server. The ID isn’t secret.
5. Save the client secret in **Settings → MCP servers**. First check that the
   address it says the secret will go to belongs to the service.

Use a new app for this, not the one people sign in to Dipper with. Google’s
services need one marked for an AI agent, and Dipper refuses the other. They can all
share that one: Dipper fills it in when you add the next, and replacing or removing
its secret counts for all of them.

### Slack

Dipper fills in the Slack app for you, so there’s nothing to type in Slack.

1. In **Settings → MCP servers**, select **Add server**, pick **Slack**, then select
   **Create the app in Slack**. Slack opens with the app filled in.
2. Pick your Slack workspace and create the app. If Slack didn’t fill it in, open
   **Or copy the app manifest** in Dipper, copy the manifest, and paste it in Slack as
   JSON when you create an app from a manifest.
3. On the app’s **Basic Information** page, under **App Credentials**, copy the client
   ID into Dipper and select **Add Slack**. Dipper then asks for the client secret, which
   is in the same place.
4. Sign in under **Settings → MCP sign-ins**. If your Slack workspace approves apps, a
   Slack admin has to approve this one first.

Dipper can then search and read public channels and look people up, as each person who
signs in. It can’t read private channels or direct messages, or post. To allow more, add
the user scopes [Slack lists for each tool](https://docs.slack.dev/ai/slack-mcp-server/#oauth-scopes)
to the app under **OAuth & Permissions**, add the same ones to **Scopes** when you edit
Slack in Dipper, then sign out and in again.

If Slack refuses with a message about MCP, open the app’s settings in Slack and check
that its MCP server switch, under **Agents**, is on.

## Use one shared key

Use this for an API key, an access token or a service key. Choose **One shared
key** when you add the server, then save the key in **Settings → MCP servers**.
Dipper sends it as a bearer token, which most servers want. If the service wants
the key in a header of its own, enter that header’s name.

Everyone in the workspace, viewers included, then acts as one account in that
service, and the service can’t tell who did what. Prefer a key made for Dipper
over one from a person’s own account, so it keeps working when they leave. Give it
as little access as you can, and keep the tools that make changes on **Ask first**
or **Never allow**.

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
  **Never allow**. You can also ask for this in
  chat, by the server’s name.
- **Ask before everything.** Set both groups to **Ask first**.
- **Treat one tool differently.** Give that tool its own setting. It counts
  instead of its group’s, until you put it back to the group’s.

These are the limits for everyone, and they apply straight away. The chat’s own
**Auto** never skips a tool set to **Ask first**.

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

A routine [handed to the workspace](routines.md#hand-a-routine-to-the-workspace) has no
sign-in of its own. Someone who looks after it can lend theirs, for reading only, and take
it back at any time.

### Run the same lookup every time, without AI

Ask Dipper for a function that does the lookup, such as a Slack search for “late order”, then
for a routine that runs it. The same calls run each time and no AI is used, unless you
ask for a summary too. It can make several calls and use more than one service.

- An editor can keep a function to themselves, and run it by hand or in their own routine.
  If its code changes, the routine pauses until you allow it again.
- To share one, ask a developer or an admin to publish it. Anyone can then run it, and it
  always uses the sign-in of the person running it, or of the routine’s owner.
- It uses only tools set to **Always allow**, for the workspace and for you.
- It can make changes too, such as replying to a ticket. Dipper first shows you what it would
  change and asks. You can allow it once, or until its code changes.
- One function can use several services, so it can put what it read in one into another, such as
  a ticket’s details into an order. Dipper says so before you allow it, and names each service.
- A routine handed to the workspace can’t use a person’s sign-in this way. One shared
  key works.

## Keep a service to some people

Everyone can use a server until a developer or an admin says otherwise. Ask in chat, such
as “only the support group may use the helpdesk”. Developers and admins can always use it,
and nobody else sees it any more. Ask to open it to everyone again to undo it.

## What the service and the AI model see

What Dipper sends a tool goes to that service, and what the tool answers goes to
the AI model. If you don’t have the `pii` scope, Dipper hides email addresses and
phone numbers in the answers, but not names or what people wrote. Answers stay in
your conversation like any other result. Developers and admins can list the changes Dipper
made in other services. With your own sign-in, that list names the tool, not what you sent.

## Troubleshooting

- **Dipper asks you to sign in again.** The service ended your sign-in, or an
  admin changed the server’s address. Sign in again in **Settings → MCP sign-ins**.
- **Dipper says an admin has to register it first.** The service needs a client
  ID and a secret. An admin [registers Dipper](#register-dipper-with-a-service) and
  adds both in **Settings → MCP servers**.
- **The service refuses every sign-in.** It may not have approved Dipper yet, or
  may need your Dipper at a public `https` address. Check the service’s docs.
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
