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

A change is sent as the function makes it and answers like any request, so a later step can use the reply:

```python
"""Orders each SKU from the supplier."""

import dipper


def run(skus: list[str]):
    shop = dipper.http("supplier")
    order = shop.post("/orders", json={"customer": 7})
    if not order.ok:
        return {"summary": f"The supplier said no: {order.text}"}
    order_id = order.json()["id"]
    for sku in skus:
        shop.post(f"/orders/{order_id}/lines", json={"sku": sku}).check()
    return {"summary": f"Order {order_id} has {len(skus)} lines."}
```

- **`function.run` lists the changes and makes none.** The list is written from the requests themselves, never from what the function or an AI model says of them. A `GET` is answered, as is a `POST` to a path listed as only reading. `.check()` takes a change as accepted. When the function reads the reply to one, the run ends there without an error, and the list says that later steps depend on that reply. A long list inside a request is given as how many it holds. Each change is shown whole, and one over 10,000 characters is refused, not cut. A scheduled routine, whose owner allowed the code and a limit, may still send one, and so may a function a person already allowed until its code changes.
- **`function.apply` runs the function for real.** Each `POST`, `PUT`, `PATCH`, or `DELETE` is sent when the function makes it. A refusal, such as a 404 or a 422, comes back as an answer the function can act on, and `.check()` stops the function at one.
- **A person allows it once, until its code changes.** The first time, the chat asks, in every [approval mode](commands.md) and on a card of its own. The question names the function, the tools it can change, [MCP servers](mcp-servers.md#in-a-function) among them, and the limit, and lists what `function.run` lists. For a function that uses more than one tool, it says that the function can pass what your sign-in can read in one to the others. "Allow until its code changes" lets it run again without asking, in chat or on a schedule, with any inputs, so the person doesn't see those later changes before they are sent. "Allow once" covers that one run.
- **What a yes covers.** Only the runs of the person who gave it, the code of the function and of every function it uses, and the limit and data age they saw. Other code, a higher limit, or older data asks again. A turn that an outside message started always asks. `function.approval.list` shows a person's own, and `function.approval.revoke` takes one back.
- **A limit.** 25 changes a run unless the call says, and at most 50, through connections and MCP servers together. Dipper refuses the next one and stops the run. When the list is already over the limit, Dipper doesn't ask.
- **Not on old data.** When the tables a function was given are complete only up to a time more than 48 hours ago, or the hours the call says, the function doesn't start. What a function reads for itself has no known time, so it checks that itself.
- **Each change is sent once.** When a tool never answers, or answers that it failed, the change may have happened. After that, and after a tool asks to slow down, Dipper sends nothing more in that run, even when the function catches the error. It never sends a change again by itself, and asks the person to look in the tool.
- **What was changed stays.** A run that stops partway, at the limit or on an error, undoes nothing. Its result says which changes went through, in chat and in a routine's report. A new run would start from the beginning, so a routine pauses until its owner has looked.
- **On a schedule,** a [routine without AI](routines.md#a-routine-without-ai) runs `function.apply`.
- **The list a person sees** before they allow it, in chat or for a routine, is the result of a `function.run` of their own: the one from the last 10 minutes, when it was of the same published code with the same inputs, or else a new one. When that takes longer than [20 seconds](functions.md#where-it-runs), Dipper asks nothing yet. The agent says it is still working out what would change, and asks once the run has ended. A run that failed or was stopped is no list, so the question isn't asked and the agent says why.
- **A whole number too long** for Dipper to pass on exactly is refused: send such an ID as text.

**Who may use one:** developers and admins, and the people and groups an admin names with `connection.share`. Being able to run a function isn't enough, since the function would change something as the company. Dipper checks at each run, in a routine as its owner, so taking someone off the list stops their routines too. [MCP servers](mcp-servers.md#who-may-use-one) have the same rule, though they start open to everyone.

**Customers' contact details** go out only from the run of someone who [may see them](privacy-and-retention.md#what-reaches-an-ai-model). For anyone else a function gets them blanked out. Dipper checks each change before it sends it, and stops the run at one that holds what it blanked out.

Claude and ChatGPT can't make changes this way, since Dipper can't see what the person was asked there.

### The record

Dipper writes down each change before it sends it, as one that may or may not have happened, and then what the tool answered. So a server that stops halfway loses none. `usage.audit` with `outside: true` lists them for developers and admins: when, as whom, which function, what was sent, and the start of the answer, with contact details left out. Changes made through an [MCP server](mcp-servers.md)'s tools are in the same list, by a function or straight from chat. For one made with a person's own sign-in it names only the tool, since what they sent and were told is theirs. They are lines of the [action log](measurement.md#the-action-log). What was sent and answered is cleared after [365 days](privacy-and-retention.md), and the rest stays.

## Saving one

- **Developers and admins** save, change, and remove connections: in the form chat shows ([below](#from-chat)), in Settings → Keys to your tools (part of AI and API keys for an admin) ([settings](settings.md#workspace)), or with `connection.save` and `connection.remove` on the CLI, which asks for the key hidden. The agent itself never saves one, nor does MCP, a script, or an API token. It can remove one, and asks first.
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
| `connection.list` | Everyone | For editors and admins, each outside API's address, what it is for, who may use it, who saved it, and the functions that use it. For everyone, the [MCP servers](mcp-servers.md) they may use |
| `connection.key.form` | Developers and admins, in chat | Shows the form for a key, filled in |
| `connection.save` | Developers and admins, in person | Saves one |
| `connection.remove` | Developers and admins | Forgets one: `kind: api` or `kind: mcp` |
| `connection.share` | Admins, and developers for an MCP server | Names the people and groups who may use an API that makes changes, or an MCP server |
| `connection.request` | A published function's run, and developers and admins, in chat too | One request that reads, or a change for a function that `function.apply` runs |
| `usage.audit` with `outside: true` | Developers and admins | What Dipper changed in other tools, through a connection or an MCP server |
| `function.apply` | Whoever may use the connection or the MCP server | Runs a function and makes its changes as it goes |
| `function.approval.list`, `function.approval.revoke` | Everyone, for their own | Which functions run without asking them, and taking that back |

## Later

- **Other ways to sign in.** A connection holds one key, in one header. A username and password go in only as the Basic header's encoded text. A key in the address, several secrets, and an OAuth sign-in that renews itself aren't supported.
- **Files and forms.** A request's body is JSON.
