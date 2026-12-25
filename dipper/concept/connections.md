# Connections

A connection is a saved key and the address it may be used at. [Functions](functions.md) read from the outside API there without ever seeing the key: "what did each campaign spend this week?" can come straight from the ad tool, today, with no load to build first.

- **A connection is for asking.** A [load](connectors.md) keeps a table in the warehouse up to date. A connection answers a function once, and nothing is kept but what the function returns.
- **It isn't an [MCP server](mcp-servers.md).** There the chat picks from a service's own tools, one call at a time. Here saved code calls the service's API, so it does the same thing on every run.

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
- **The run still has no network.** A request is a `connection.read` call over the [sandbox's](sandbox.md#security) pipe. Dipper checks it, adds the key, sends it through the stack's Smokescreen, and hands back the answer with the key taken out, in the forms an API might repeat it in: as it is, in JSON, in an address, and in Base64.
- **Only a function people published.** The connection's ID is written out in the source, so the question before a publish names each connection the function reads, and `connection.list` says which functions use one. A script in chat can't use a connection, and neither can an app's own function. A developer or an admin can run their draft of one to try it.
- **Or a look, in chat.** A developer or an admin can ask "what do our email lists look like?", and the chat makes the request with `connection.read` and shows what came back. Nothing is saved, and it can only read. The chat gets at most 20,000 characters of an answer, with contact details [blanked out](privacy-and-retention.md#what-reaches-an-ai-model) for someone who may not see them. Nobody else can look this way, since outside data has none of the access rules the warehouse's tables have.
- **Anyone who may run the function gets what it returns.** The outside API sees the key, not the person, so it can't hold anything back from one of them. Whoever publishes the function decides what it returns.
- **Limits.** Dipper waits up to 30 seconds for an answer. Requests count as the run's [command calls](sandbox.md#security). A redirect isn't followed, since the key would go along. A request that fails isn't sent again by itself.
- **A function that reads always runs.** An equal run doesn't get the earlier result, since the API may have a new answer.
- **What comes back is untrusted,** as from any outside service ([untrusted content](agent-runtime.md#untrusted-content)).

## What a reading key can do

**A key saved for reading can't make a change through Dipper.** Every connection is one for reading today. So nobody who can run a function, or write one, can use its key to change something in the tool.

- **GET, and nothing else.** A `POST` goes only to a path that whoever saved the connection listed as only reading, such as a search or a report. No other method exists.
- **No way around it.** Dipper refuses a request that names another method in its headers, its parameters, or its body, as some APIs allow, and one that asks a GraphQL API for a mutation.
- **Only at its own address.** A request outside the saved address is refused, `..` included. The key goes in the header it was saved for, and a function can't set that header.
- **The tool's own limit comes first.** Dipper can't know that an API keeps its GETs harmless. The form asks for a key that is read-only in the tool too.

## Saving one

- **Developers and admins** save, change, and remove connections, in Settings → AI and API keys ([settings](settings.md#workspace)) or with `connection.save` and `connection.remove` on the CLI, which asks for the key hidden. Never in chat, through MCP, in a script, or with an API token.
- **What is saved:** a name, an https address, the header that carries the key (`Authorization: Bearer {key}` unless the API wants another), the paths where a `POST` only reads, and the key.
- **A change needs the key again,** so nobody can point a saved key at another address.
- **Removing one** makes the functions that use it fail from then on. It doesn't end the key in the tool.

## The keychain

Connections and what people save for [MCP servers](mcp-servers.md#sign-ins-and-keys) are kept in one place, the keychain, in the stack's Postgres. Each is encrypted with AES-256-GCM under a key made from Dipper's sign-in secret (`DIPPER_AUTH_SECRET`), and a connection's address is sealed with its key. If that secret changes, none can be opened: Settings says which, and someone saves each again.

- **Nobody can read a key back,** and none reaches an AI model, a log, or the client repo. Settings shows who saved it and when.
- **Sources' keys stay with Dipper Connectors** ([the key](connectors.md#the-key)), which reads them where the loads run.
- **On a developer's own machine** with the "viewing as" picker, keys live in memory and end with the process.

## Commands

| Command | Who | What it does |
|---|---|---|
| `connection.list` | Editors and admins | Each connection's address, who saved it, and the functions that use it |
| `connection.save`, `connection.remove` | Developers and admins, in person | Saves or forgets one |
| `connection.read` | A published function's run, and developers and admins, in chat too | One request that reads |

## Later

- **Changes.** A separate kind of connection, with its own key and a list of who may use it. A function's changes wait until it ends, and Dipper then makes each one once, within a limit, after showing them. A connection never switches from reading to changes.
- **AI providers' keys** move into the keychain too.
