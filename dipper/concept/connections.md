# Connections

A connection is a saved key and the address it may be used at. [Functions](functions.md) use the outside API there without ever seeing the key: "what did each campaign spend this week?" can come straight from the ad tool, today, with no load to build first, and "pause the ones that lose money" can go back to it. Each connection is for one or the other: reading, or making changes.

- **A connection is for asking.** A [load](connectors.md) keeps a table in the warehouse up to date. A connection answers a function once, and nothing is kept but what the function returns.
- **It isn't an [MCP server](mcp-servers.md).** There Dipper uses a service's own tools as each person, from chat or a [function](mcp-servers.md#in-a-function). Here saved code calls the service's API with one key the company saved.

## Reading through one

```python
"""What each campaign spent lately, from the ad tool itself."""

import dipper
import pandas as pd


def run(days: int):
    ads = dipper.http("ads")
    page = ads.get("/campaigns", params={"days": days})
    return pd.DataFrame(page.json()["data"])
```

- **`dipper.http("ads")`** gives `get` and `post`. Each answer has a `status`, `ok`, `headers`, `text`, and `json()`, as in a [custom pipe's code](connectors.md#the-draft). `get` takes a path under the connection's address, or a next page's whole address.
- **The run still has no network.** A request is a `connection.request` call over the [sandbox's](sandbox.md#security) pipe. Dipper checks it, adds the key, sends it through the stack's Smokescreen, and hands back the answer with the key taken out, in the forms an API might repeat it in: as it is, in JSON, in an address, and in Base64.
- **Only a function people published.** The connection's ID is written out in the source, so the question before a publish names each connection the function reads, and `connection.list` says which functions use one. A script in chat can't use a connection, and neither can an app's own function. A developer or an admin can run their draft of one to try it.
- **Or a look, in chat.** A developer or an admin can ask "what do our email lists look like?", and the chat makes the request with `connection.request` and shows what came back. Nothing is saved, and it can only read. The chat gets at most 20,000 characters of an answer, with contact details [blanked out](privacy-and-retention.md#what-reaches-an-ai-model) for someone who may not see them. Nobody else can look this way, since outside data has none of the access rules the warehouse's tables have.
- **Anyone who may run the function gets what it returns.** The outside API sees the key, not the person, so it can't hold anything back from one of them. Whoever publishes the function decides what it returns.
- **Dipper says who it is.** Every request carries `User-Agent: Dipper` unless the function sets its own, since some APIs refuse one that doesn't.
- **Limits.** Dipper waits up to 30 seconds for an answer. Requests count as the run's [command calls](sandbox.md#security). A redirect isn't followed, since the key would go along. A request that fails isn't sent again by itself.
- **A function that reads always runs.** An equal run doesn't get the earlier result, since the API may have a new answer.
- **What comes back is untrusted,** as from any outside service ([untrusted content](agent-runtime.md#untrusted-content)).

## What a reading key can do

**A key saved for reading can't make a change through Dipper.** So nobody who can run a function, or write one, can use its key to change something in the tool.

- **GET, and nothing else.** A `POST` goes only to a path that whoever saved the connection listed as only reading, such as a search or a report. Every other request is refused.
- **No way around it.** Dipper refuses a request that names another method in its headers, its parameters, or its body, as some APIs allow, and one that asks a GraphQL API for a mutation, in its address or its body. It also refuses one that names a saved GraphQL query by its ID without the query's text, since Dipper can't tell what that does.
- **Only at its own address.** A request outside the saved address is refused, `..` included. The key goes in the header it was saved for, and a function can't set that header.
- **The tool's own limit comes first.** Dipper can't know that an API keeps its GETs harmless. The form asks for a key that is read-only in the tool too.

## Making changes

"Turn off spend for anything under 2x ROAS" needs a key that can change something. That is a connection of its own, with a key of its own, and **a connection never switches** from one kind to the other.

```python
"""Pauses each ad that earned less than it should for what it cost."""

import dipper


def run(roas: float):
    ads = dipper.http("meta-ads")
    rows = ads.get("/ads").json()["data"]
    for ad in rows:
        if ad["sales"] < roas * ad["spend"]:
            ads.patch(f"/ads/{ad['id']}", json={"status": "PAUSED"})
```

- **A change waits until the function has ended.** Through such a connection a `GET` is answered at once, as is a `POST` to a path listed as only reading. Any other `POST`, `PUT`, `PATCH`, or `DELETE` isn't sent: Dipper keeps it in order and gives the function nothing back, so a function works out every change from what it read first. One that fails halfway changes nothing.
- **`function.run` lists the changes and makes none.** The list is written from the requests themselves, never from what the function or an AI model says of them. A long list inside a request is given as how many it holds.
- **`function.apply` makes them, after a person's yes to that very list.** It runs the function again, and sends nothing when the code or the list is different by then. The question shows every change whole, in every [approval mode](commands.md), and never shares a card with another. A change over 10,000 characters is refused, not cut. A scheduled routine, whose owner allowed the code and a limit, may still send one.
- **A limit.** A run that asks for more than its limit makes none of them: 25 unless the call says, and at most 50.
- **Not on old data.** When the tables a function was given are complete only up to a time more than 48 hours ago, or the hours the call says, nothing is sent. What a function reads for itself has no known time, so it checks that itself.
- **Each change is sent once.** A tool that refuses one doesn't stop the rest. One that asks to slow down does, and the result says how many weren't sent. When a tool never answers, or answers that it failed, the change may have happened: Dipper sends none of the rest, never sends it again by itself, and asks the person to look in the tool.
- **On a schedule,** a [routine without AI](routines.md#a-routine-without-ai) runs `function.apply`.

**Who may use one:** developers and admins, and the people and groups an admin names with `connection.share`. Being able to run a function isn't enough, since the function would change something as the company. Dipper checks at each run, in a routine as its owner, so taking someone off the list stops their routines too. [MCP servers](mcp-servers.md#who-may-use-one) have the same rule, though they start open to everyone.

**Customers' contact details** go out only from the run of someone who [may see them](privacy-and-retention.md#what-reaches-an-ai-model). For anyone else a function gets them blanked out, and Dipper refuses to send what it blanked out.

Claude and ChatGPT can't make changes this way, since Dipper can't see what the person was asked there.

### The record

Dipper writes down each change before it sends it, as one that may or may not have happened, and then what the tool answered. So a server that stops halfway loses none. `connection.changes` lists them for developers and admins: when, as whom, which function, what was sent, and the start of the answer, with contact details left out. Changes made through an [MCP server](mcp-servers.md)'s tools are in the same list, by a function or straight from chat. For one made with a person's own sign-in it names only the tool, since what they sent and were told is theirs. They are lines of the [action log](measurement.md#the-action-log). What was sent and answered is cleared after [365 days](privacy-and-retention.md), and the rest stays.

## Saving one

- **Developers and admins** save, change, and remove connections: in the form chat shows ([below](#from-chat)), in Settings → Keys to your tools (part of AI and API keys for an admin) ([settings](settings.md#workspace)), or with `connection.save` and `connection.remove` on the CLI, which asks for the key hidden. The agent itself never saves one, nor does MCP, a script, or an API token.
- **What is saved:** what the key is for, a name, an https address, the header that carries the key (`Authorization: Bearer {key}` unless the API wants another), other headers every request carries, such as the API's version, the paths where a `POST` only reads, and the key.
- **A change needs the key again,** so nobody can point a saved key at another address.
- **Removing one** makes the functions that use it fail from then on. It doesn't end the key in the tool.

### From chat

"Set up a read-only key for our web shop" is enough. The person makes the key and enters it, and Dipper does the rest.

- **Dipper looks up how the tool's API works.** The agent reads the tool's own documentation with `web.read`, which asks before a new site, for the address, the header that carries the key, any other header it needs, where to make a key that only reads, and a small read to try it with.
- **A form with everything but the key.** `connection.key.form` shows a card with the address, what Dipper can do there, how the key is sent, and where to make it. When it would take a saved one's place at another address, it shows that address too. The key goes from the form to the keychain, as from Settings, and never reaches the conversation or the agent.
- **The person confirms the address.** A page the agent read could have fooled it, so the form shows the whole address and says to check it. The key goes nowhere else, and the form can't change after it is shown. A newer form for the same connection replaces it.
- **Tried as it is saved.** Dipper sends the one read the form names. The card says whether the tool answered, and the person's message to the agent says so too, with a refusal's status and never what the tool wrote. So the agent carries on, or finds out what is wrong from the documentation before it blames the key. The key stays saved either way.
- **In an old conversation** the card says who saved the key and when, and is gone once other details were saved in its place.

## The keychain

Connections, [AI providers' keys](models-and-usage.md#providers-and-keys), and what people save for [MCP servers](mcp-servers.md#sign-ins-and-keys) are kept in one place, the keychain, in the stack's Postgres. Each is encrypted with AES-256-GCM under a key made from Dipper's sign-in secret (`DIPPER_AUTH_SECRET`), and each address is sealed with its key. If that secret changes, none can be opened: Settings says which, and someone saves each again.

- **Nobody can read a key back,** and none reaches an AI model, a log, or the client repo. Settings shows who saved it and when.
- **Kinds of key never mix.** Each is opened only by what uses it: an AI provider's key can't be used by a function, nor a connection's by the chat's AI model.
- **Sources' keys stay with Dipper Connectors** ([the key](connectors.md#the-key)), which reads them where the loads run.
- **On a developer's own machine** with the "viewing as" picker, connections and MCP sign-ins live in memory and end with the process, since anyone there can act as anyone. An AI provider's key takes a real sign-in to save, so it is kept.

## Commands

| Command | Who | What it does |
|---|---|---|
| `connection.list` | Editors and admins | Each connection's address, what it is for, who may use it, who saved it, and the functions that use it |
| `connection.key.form` | Developers and admins, in chat | Shows the form for a key, filled in |
| `connection.save`, `connection.remove` | Developers and admins, in person | Saves or forgets one |
| `connection.share` | Admins | Names the people and groups who may use one that makes changes |
| `connection.request` | A published function's run, and developers and admins, in chat too | One request that reads. A function's change waits |
| `connection.changes` | Developers and admins | What Dipper changed in other tools, through a connection or an MCP server |
| `function.apply` | Whoever may use the connection or the MCP server | Runs a function and makes the changes it asked for |

## Later

- **Other ways to sign in.** A connection holds one key, in one header. A username and password go in only as the Basic header's encoded text. A key in the address, several secrets, and an OAuth sign-in that renews itself aren't supported.
- **Files and forms.** A request's body is JSON.
