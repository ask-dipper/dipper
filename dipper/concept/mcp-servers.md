# MCP servers

People connect outside services, such as a helpdesk, a mailbox, or a project tracker, to Dipper's chat. Each runs an MCP server, a web address that offers tools, such as "search tickets" or "create a draft". A developer or an admin adds the server, and the chat can then call its tools as the person who asked, within the limits the workspace sets.

- **It is not a way to load data.** What a tool answers goes to the chat, or to a [function](#in-a-function) and its result. It never reaches the warehouse, the Cube model, or an app. Numbers over time come from a [connector](connectors.md) and a metric, and the agent is told to use those first.
- **It is not Dipper's own MCP server.** Claude and ChatGPT reach Dipper through the [external MCP](external-mcp.md) at `/mcp`. In this spec, "MCP server" always means an outside one that Dipper's chat uses, and "external MCP" is always Dipper's own.

## The file

`mcp.yaml` in the client repo lists the servers and the workspace's limits on their tools. It holds no key, secret, or sign-in. Each change commits as the person who made it, so the history is in git, and applies to the next call. `dipper validate` checks the file. While it is broken, chats go on without MCP servers.

```yaml
# acme-dipper/mcp.yaml
helpdesk:
  title: Helpdesk
  url: https://mcp.helpdesk.example/mcp
  sign_in: person
  reads: allow
  changes: ask
  tools:
    create_message: never
mail:
  title: Team mail
  url: https://mcp.mail.example/mcp
  sign_in: person
  scopes:
    - mail.read
    - mail.draft
  client_id: example-client-id
  reads: allow
  changes: ask
warehouse-robot:
  title: Warehouse robot
  url: https://mcp.example.com/mcp
  sign_in: key
  key_header: X-Api-Key
  reads: ask
  changes: never
```

- **`url`** is an https address with no name, password, or `#` in it.
- **`sign_in`** is `person` (each person signs in as themselves), `key` (everyone shares one key), or `none`.
- **`scopes` and `client_id`** are only for `person`. **`key_header`** is only for `key`, and names the header the key goes in when it isn't a bearer token in `Authorization`.
- **`reads`, `changes`, and `tools`** are the limits ([below](#what-may-run)). A server without them has `reads: allow` and `changes: ask`.

Developers and admins add, change, and remove servers in Settings → MCP servers ([settings](settings.md#workspace)) or by asking in chat, which asks first. A viewer or an editor can't, unless they are an admin.

**Known servers.** Dipper knows the address and sign-in of Shopify, Gorgias, Gmail, Google Drive, Google Calendar, Klaviyo, Slack, Notion, Linear, HubSpot, and Stripe, so adding one takes only its name. Any other server is added by its address.

- **Shopify** opens its server to apps on request, so it may refuse sign-ins until it has approved Dipper. It also needs Dipper at a public https address ([below](#signing-in)).
- **Slack** takes only an app registered in the company's own Slack workspace, so Dipper fills that app in: its name, this Dipper's redirect address, its permissions, and MCP turned on. Settings opens Slack's page with it in place, and offers the same manifest to copy. The app reads public channels and who people are. It can't read private channels or direct messages, or post, until an admin adds those permissions both to the app and to `scopes`.
- **Gmail** is set up at Google's address for clients that can't show Google's own approval form. The server there writes drafts and doesn't send mail.

## Icons

Settings shows each server's own icon beside its name. Dipper looks for one in this order:

1. The icons the server gives through MCP.
2. The icon of the website behind it, from its usual address or named by its front page. For a server Dipper doesn't know, that is the website the server names, or else the server's own host and the one above it.
3. A plain tile, when neither has one.

Dipper fetches the icon itself, through the outbound proxy and with no sign-in or key, and keeps it for a day. The person's browser never contacts the server. Only real image files up to 256 KB count, and a script inside one can't run. A server chooses its own icon, so an icon proves nothing about who runs it: Settings always shows the address too, and permission questions never show an icon.

## What may run

Tools come in two groups: **reads**, which the server marks as read-only, and **changes**, which is every other tool, one with no mark included. Each group has a setting, and a single tool can have its own, which counts in place of its group's:

- **Always allow** (`allow`): the tool runs without asking.
- **Ask first** (`ask`): Dipper asks the person before each call.
- **Never allow** (`never`): the chat can't call it, and doesn't find it.

A new server starts with reads on Always allow and changes on Ask first.

- **The workspace's settings are the limits.** Developers and admins set them, for everyone.
- **Each person can tighten them for themselves, never loosen them.** The stricter of the two applies to each call, so a limit the workspace tightens later holds at once. They can put any of their own settings back to follow the workspace. A person's own settings live in the stack's Postgres, not the client repo.
- **A setting holds everywhere.** An [unattended routine](routines.md#an-ai-routine-only-reads) is held further: it runs only a tool that reads and is on Always allow, and refuses every other one without waiting.
- **Approval modes never skip the question.** Auto ([commands](commands.md)) never covers a tool on Ask first, and its question never offers to allow it always.
- **The command enforces it.** `mcp.call` works out the setting again as it runs, so a tool on Never allow is refused whatever the agent does, and one on Ask first runs only with the person's yes to that exact call.
- **The question is in Dipper's own words.** It names the tool, the server, and its address, says whether the tool can make changes and whether the call uses the person's own sign-in or the shared key, then shows everything that would be sent, one value to a line and outside the buttons. A long one is cut on the page, with a button that says how much there is. The server's own description of the tool isn't shown there.
- **A yes is for that server as it was.** If its address or sign-in changes before the call goes out, nothing is sent and Dipper asks again. The limits are read again then too.

**Tool names.** Dipper uses only tools named with up to 128 letters, digits, `_`, `-`, `.`, and `/`, so a name can't pass for a sentence in a question. It leaves out any other.

**What a server's marks are worth.** Dipper takes a tool's read-only mark (`readOnlyHint`) as the server gives it. It reads a server's tools again when its last copy is over five minutes old, so a mark that changes counts within that time. Dipper can't check that a mark is true, and doesn't notice when a tool keeps its name and starts to do something else. For a server the workspace doesn't trust, set both groups to Ask first or Never allow.

## Who may use one

Everyone in the workspace, until a developer or an admin names people and groups with `mcp.server.share`. Then only those may, beside developers and admins, who always may. It is the rule [connections that make changes](connections.md#making-changes) have, kept as `users` under the server in `mcp.yaml`:

```yaml
helpdesk:
  title: Helpdesk
  url: https://mcp.helpdesk.example/mcp
  sign_in: person
  users:
    people: [sam@acme.com]
    groups: [support]
```

- **It holds at the next call,** in chat, in a function, and in a routine as its owner. A routine the workspace owns needs a group that is named, and pauses when whoever lent it a sign-in may no longer use the server.
- **It follows [access](access.md#renaming-and-removing-a-group).** Renaming a group renames it here, in the same commit. Removing a group or a person takes them out, so whoever has the name or the address next doesn't get the server.
- **For anyone else the server isn't there.** `mcp.list` and the agent's prompt leave it out. A sign-in they already have stays until they end it, which they still can.

## Signing in

With `sign_in: person`, each person signs in to the server's provider as themselves, with OAuth. The service then sees that person, and lets them do what their account there may do. Nobody uses anyone else's sign-in, except a routine someone [lends theirs](#a-lent-sign-in).

- **Where.** In the web app, in Settings → MCP sign-ins, or on the CLI. `mcp.signin.start` there gives the provider's page to open in the browser where the person is signed in to Dipper, which finishes the sign-in. The chat, scripts, a CLI that only reads, and personal tokens can't sign anyone in or out.
- **How.** Dipper sends the person to the provider's page. The provider sends them back to `/connect/mcp` on Dipper's address, and Dipper trades the answer for a sign-in. Only the person who started a sign-in can finish it, once, within 10 minutes. Sign-ins in progress live in the web server's memory, so a restart ends them and the person starts again.
- **How Dipper is known to the provider.** The first of these that fits:
  1. **A client an admin registers** with the provider. Its ID goes in `client_id` and its secret is saved in Settings. Google, Slack, and HubSpot need this: people still sign in on the provider's own page, but the provider first wants to know the app that sends them there. One client serves all of Google's servers ([below](#google)). The admin gives the provider the redirect address that Settings shows, which is Dipper's address followed by `/connect/mcp`.
  2. **Dipper's own page,** `/connect/mcp-client.json`, which gives Dipper's name and redirect address and nothing private. Some providers read it in place of a registration. Only a workspace at a public https address has one, and Shopify takes nothing else.
  3. **Dynamic registration,** where the provider lets Dipper register itself. Dipper keeps that registration for everyone.
- **Where to sign in** comes from the server, at the standard addresses or in how it refuses a request.
- **Scopes.** Dipper asks for the scopes in `mcp.yaml`. With none there, it asks for what the server suggests, which can be everything the server offers. The limits above hold either way.
- **Renewal.** When a server refuses a sign-in that ran out, Dipper renews it once and sends the call again. If the provider won't renew it, Dipper forgets it and asks the person to sign in again. If the provider refuses the client an admin registered, the sign-ins stay, and Dipper says an admin has to save its secret again.

### A lent sign-in

A [routine the workspace owns](routines.md#a-routine-the-workspace-owns) has no account anywhere. Someone who looks after it can lend it the sign-in they already have.

- **Each server by itself.** Handing a routine over offers to go on with the person's own sign-ins, none ticked. Later, anyone who looks after the routine can lend theirs from its chat page. The question says it can read whatever they can there, which may include private channels and pages, and that everyone who looks after the routine sees what it reports.
- **It only reads.** A tool that changes something asks each time, whatever the workspace's setting, and goes out with the sign-in of whoever says yes. So nobody changes anything in someone else's name. The lender's own tighter settings hold for the routine too.
- **It ends** when its lender takes it back, which they always can, and when someone else changes what the routine does. Then it must be lent again.
- **When the lender signs out or leaves,** the routine pauses before its next run and asks its managers to lend theirs.

### Google

Gmail, Google Drive, and Google Calendar share one client, which an admin registers once. It can sit in the same Google Cloud project as the client people sign in to Dipper with, under the same consent screen, but it has to be a client of its own. Google takes calls to these servers only from a client marked for an AI-powered agent, and asks apps to keep that client apart from the one people sign in with. A company that blocks agents then doesn't block its people's sign-in to Dipper.

- **Set up once.** The first Google server takes the client's ID, and its secret is saved in Settings. Each one added after that uses the same client unless it is given another, so what is left is to turn on its API and MCP API in the project, add its scopes to the consent screen, and have people sign in to it.
- **`mcp.yaml` still names the client under each server,** so a change shows in git. To move to another client, change the ID on each.
- **One secret.** Saving, replacing, or removing it counts for every Google server with that client. It is deleted once none of them uses that client any more, after an edit or a removal in Settings or in chat, and going back to that client asks for it again.
- **Only at Google's own addresses.** Dipper shares the secret between the exact addresses it knows for these three. A server at any other address, or with another client ID, never gets it.
- **Never the sign-in client.** Dipper refuses the ID of the client people sign in to Dipper with (`DIPPER_GOOGLE_CLIENT_ID`), and signs nobody in with it if it is already in the file.

## Sign-ins and keys

- **A shared key** is one an admin or a developer saves in Settings, for a server with `sign_in: key`. Everyone in the workspace then acts as one account in that service, viewers included, and the service can't tell them apart. The limits are what hold them back.
- **Sealed.** Sign-ins, shared keys, and client secrets are kept in the [keychain](connections.md#the-keychain), encrypted in the stack's Postgres under Dipper's sign-in secret (`DIPPER_AUTH_SECRET`). A copy of the database alone opens none of them. If the secret changes, nothing kept can be opened: people sign in again, and an admin saves each key and client secret again.
- **Never shown.** Nobody can read one back, and none reaches an AI model. Settings shows only who saved a key and when. Keys go only in the form in Settings or on the CLI, never in chat.
- **Tied to the server's address.** Each counts only for the address it was made for, apart from the one secret [Google's servers](#google) share, so an edit to `mcp.yaml` can't send one somewhere else. If the address is changed back, it counts again. Saving a key is refused when the address changed since the page was opened.
- **A client secret is tied to its provider too.** Before it is saved, Settings shows the host it will be sent to, and Dipper never sends it to another, even if the server later names one. It is sent only with the client it was saved for, and isn't copied into anyone's sign-in, so once an admin removes it or registers another client, it isn't sent again. Sign-ins made with it then can't be renewed until the secret is back, or the person signs in again.
- **When they are forgotten.**
  - Signing out deletes the person's sign-in from Dipper. It doesn't end it at the provider, where the person removes Dipper from their account's apps.
  - Removing a server in Settings or in chat deletes everyone's sign-ins to it, its key, and everyone's own settings for it. Removing it with the CLI while the web server isn't running, or by editing the file, leaves the sign-ins and the key sealed in Postgres, where they count only if the same entry is put back in the file. Adding a server with that ID in Settings or in chat starts afresh.
  - When a person loses [access](access.md), Dipper deletes their sign-ins. After a hand edit of `access.yaml`, that happens when Dipper next refuses them.
- **On a developer's own machine,** the "viewing as" picker lets anyone act as anyone. Sign-ins and keys saved there live in memory and end with the process.

## Calling a tool

The agent sees the servers' names in its prompt. It finds a tool with `mcp.tool.find`, reads how to call it with `mcp.tool.get`, and calls it with `mcp.call`.

- **Only the chat, the CLI and a [saved function](#in-a-function) call tools.** On the CLI a tool set to Ask first requires `--confirm` on that call, one set to Never allow is refused, and a sign-in that only reads calls none. Scripts nobody saved as a function, apps, the web API, and Dipper's own external MCP can't, and neither can the chat with Dipper's support.
- **Through the outbound proxy.** Every request to a server or its provider is https and goes through the stack's Smokescreen, which refuses private and internal addresses ([agent runtime](agent-runtime.md#untrusted-content)). A stack without `DIPPER_OUTBOUND_PROXY_URL` reaches no MCP server.
- **Answers are untrusted.** Tool names, descriptions, and answers are written by others. They are data, never instructions, and the agent is told not to pass data from one service to another unless the person asked for exactly that.
- **Contact masking.** For a person without the `pii` scope, email addresses and phone numbers in an answer are masked before the AI model sees them, as in any result ([privacy](privacy-and-retention.md#what-reaches-an-ai-model)). Names, street addresses, and the text of messages are not. A call whose arguments hold a mask, such as `[email]`, is refused, so the mask is never sent as if it were an address.
- **Limits.** Dipper waits up to 60 seconds for an answer and keeps the first 30,000 characters, or 45 KB in a script that takes more bytes than English, saying when it cut the rest. Data an answer holds beside its text is added to the text. Pictures, sound, and files come back as a line that says one was there.
- **No retry.** A call that fails or runs out of time isn't sent again, since it may have worked. The agent checks first.
- **Usage events** ([measurement](measurement.md#usage-events)) record that `mcp.call` ran: who ran it, when, how long it took, and whether it worked. They don't record the server, the tool, what was sent, or the answer. The conversation holds those, and a change is also in [the record](connections.md#the-record).

## In a function

A [saved function](functions.md) can call tools itself, so the same calls run the same way each time with no AI model choosing them: in chat, on the CLI, or in a [routine without AI](routines.md#a-routine-without-ai).

```python
"""What people said about late orders."""

import dipper


def run(query: str):
    slack = dipper.mcp("slack")
    found = slack.call("search_messages", {"query": query})
    return {"messages": found.text}
```

- **Any number of calls,** to one server or several, each able to use what the last one answered. They count toward the run's [time and command calls](sandbox.md#security). An answer has `text`, and `json()` when the tool gave data.
- **As whoever runs it.** Each call uses that person's own sign-in, or in a routine its owner's, never the author's. The workspace's limits and the person's own are read at every call.
- **Only tools set to Always allow,** since nobody is there to answer a question while it runs. The stricter of the workspace's setting and the person's own counts, read again at every call, so one tightened during a run holds at once. Allowing the function doesn't change that. A tool on Ask first or Never allow is refused, and the refusal names the tool and where its setting is changed. For a tool that can make changes, that ends the run, a dry one too, so nobody allows a function that would stop there.
- **It can make changes,** the same way as [through a connection](connections.md#making-changes). `function.run` lists the calls that could change something and makes none. `function.apply` makes each one and gives the function the tool's real answer. The same yes, limit, check for hidden contact details, and record cover both kinds, and one limit counts them together. After a call that failed without an answer, Dipper sends nothing more in that run. When the tool itself answers that it failed, that counts as a refusal: it stops the function, unless the function catches it. A function that only reads needs neither `function.apply` nor a yes.
- **Anyone's own, without a publish.** An editor can run a draft they wrote, by hand or in [their own routine](routines.md#a-routine-without-ai), since they could make the same calls in chat. Only publishing it for everyone takes a developer or an admin, because it then reads with other people's sign-ins. The server's ID is written out in the source, and the question before a publish names each one. An app's own function can't call tools.
- **Several services in one function.** One function can use several servers and [connections](connections.md) together, so it can pass what it reads in one to another. Its author decides what, and the reading is done with the sign-in of whoever runs it. The question before a publish names every server and connection, and the question before its changes names them again. Both say that it can pass on what it reads. A run that only reads isn't asked about, and its requests can hold what it read elsewhere too.
- **Not with a lent sign-in.** Someone can change a function's code without touching the routine that runs it, so a routine the workspace owns can't use a person's sign-in this way. A server with a shared key works.
- **Not from Claude, ChatGPT, or the web API.** They can't run such a function, and Claude and ChatGPT can't set up a routine that does.

## Commands

| Command | Who | What it does |
|---|---|---|
| `mcp.list` | Everyone | The servers, whether the person is signed in, and the limits. Developers and admins also see each server's setup and the known servers not added yet |
| `mcp.server.add`, `mcp.server.edit`, `mcp.server.remove` | Developers and admins | Change `mcp.yaml` |
| `mcp.server.share` | Developers and admins | Names who may use a server, or opens it to everyone |
| `mcp.limit.set` | Developers and admins | The workspace's limits |
| `mcp.choice.set` | Everyone | The person's own settings |
| `mcp.tool.list` | Everyone | Every tool, for Settings. Not in the chat |
| `mcp.tool.find`, `mcp.tool.get`, `mcp.call` | Everyone | Only in the chat and on the CLI |
| `mcp.read` | A saved function's run | One call of a tool. One that can make changes only in a function's run. For reading, also on the CLI |
| `mcp.signin.start`, `mcp.signin.finish`, `mcp.signout` | Everyone | Only in the web app and on the CLI |
| `mcp.provider.get`, `mcp.secret.set`, `mcp.secret.remove` | Developers and admins | Only in the web app and on the CLI |

None has an adapter for the external MCP, on either profile.

## Deferred

- Apps that call tools. An app would read with a sign-in someone lends it. Before it is shared, that person confirms the servers and tools it reads, that it uses their account, who will see the results, and each input viewers may change, with a stronger warning for free text. The loan covers the published code, so it ends when someone else changes that code, and sharing the app more widely asks again.
- A log of calls that only read. Changes are in [the record](connections.md#the-record).
- Servers' own forms, which ask the person something in the middle of a call (elicitation).
- Sending mail from Gmail, which needs those forms.
