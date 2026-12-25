# AI models and usage

Which AI models run the in-app agent, whose keys they run on, and how their use is measured and capped for each client. An admin sets all of it in Dipper, on the [AI and API keys](settings.md#workspace) page.

## AI models

Pi Durable gets AI models from pi-ai, so an AI model is a `provider/model` name and switching providers is a config change.

- **While building, on my own machine:** my ChatGPT subscription, through pi-ai's OpenAI Codex provider. It costs nothing extra while I build Dipper and test it against made-up data.
- **For a client:** an API key, entered by one of its admins or set on the server by whoever hosts Dipper. I suggest a primary AI model from the first brand's cost per session, answer feedback, and an [evals](evals.md) report, and an admin can choose another.

```yaml
# acme-dipper/dipper.config.yaml (excerpt)
models:
  # enabled: false                      # an admin turned chat off; leave out for on
  primary: fireworks/deepseek-<version>
  fast: openai/gpt-<version>              # optional: a cheaper model for simple chats and summaries
  fallback: anthropic/claude-<version>
  thinking: high
  # fast_thinking: medium                 # optional: leave out to follow thinking; set only to run the fast model at a different level
  router: { sample_rate: 1, threshold: 0.5 }
ai_providers:                             # optional: other addresses and other providers, never a key
  openai: { base_url: https://eu.api.openai.com/v1 }
  acme-gateway:
    name: Acme gateway
    api: openai-completions
    base_url: https://ai.acme.com/v1
    models:                               # only models Dipper doesn't know
      - { id: acme-large, context_window: 200000, max_output: 16000, price: { input: 3, output: 15 } }
usage: { fair_use: 50, ceiling: 150, per_person: 20, people: { sam@acme.com: 40 } }   # AI model cost in USD per month
```

`models.thinking` sets the default for new chats (off, minimal, low, medium, high, xhigh, or max). A server `--thinking` value takes precedence; without either, the default is high. Dipper adjusts it to a level supported by the conversation’s model. A model without reasoning has no picker. The setting does not select a fallback model. Deeper thinking can spend the monthly allowance sooner. The same fair-use accounting and ceiling apply regardless of thinking level or speed.

`models.primary` is optional. A `models` block without it runs on Dipper's default primary model, which the code names. Without a `models` block or a server `--model`, chat isn't set up. The app calls the primary model the regular one.

### Providers and keys

An admin brings the client's own keys, for the providers Dipper comes with or for any server that takes requests in OpenAI's or Anthropic's format.

- **Providers Dipper comes with:** OpenAI, Anthropic, OpenRouter, Fireworks, Groq, Together, DeepSeek, and xAI. Each needs only a key. Its address can be changed, such as to a regional one or the client's own gateway.
- **Custom providers.** An admin adds one with a name, a request format, and a base URL. The format is OpenAI chat completions, OpenAI responses, or Anthropic messages. A server that takes no key can be marked so.
- **Where they are written.** Providers, addresses, and models are in `dipper.config.yaml`, and each change commits as the admin. A key never is: it stays in the server's data folder, encrypted ([privacy](privacy-and-retention.md#keys)).
- **Checked, then saved.** Dipper asks the provider with the key before it keeps it. A key the provider refuses isn't saved. When the provider can't be asked, the key is saved and Dipper says it wasn't checked.
- **Never shown again.** Dipper shows only who entered a key, when, and its last four characters. Replacing it takes the same form.
- **A key belongs to its address.** It is sent only to the base URL it was entered for, path included, since a shared gateway can serve another account at another path. A slash on the end makes no difference. Changing any other part of a provider's address deletes its saved key, and the admin enters the new one. A file changed by hand to point somewhere else gets no key.
- **A saved key comes before the host's.** A host key, set on the server in `.env`, is used when no key is saved, and only at the provider's own address, never at a changed one or for a custom provider. A saved key that no longer opens, since the sign-in secret changed, is not replaced by the server's: the admin enters it again or removes it.
- **A host key is the host's alone.** No command or page shows, changes, or removes it. An admin can only enter the workspace's own key, which is used instead. On a host key Dipper runs only models with a price above 0 in its own catalog, so nothing is spent there that the host limit doesn't count.
- **Only the public internet.** Dipper reaches a custom provider or a changed address over HTTPS, checks where the name leads each time it connects, and refuses private addresses and redirects, so an address can't be used to reach the stack's own network. Whoever hosts Dipper can allow a private host by name with `DIPPER_AI_PRIVATE_HOSTS`, for a model the client runs itself. A cloud's metadata address is always refused.
- **Jev's key** is TypeSafe's, and is entered the same way. It turns on [routing](#routing-the-first-message), where that is chosen, and the Auto [approval mode](commands.md).
- **Where.** `ai.key.set`, `ai.key.remove`, `ai.provider.save`, and `ai.provider.remove` are for the page and the CLI, not the chat or external MCP: a key never passes through an AI model, and an address decides who receives every conversation.
- **Nothing in use is taken away.** Removing a key that the primary or fast model runs on is refused unless a host key that can run the model would take over, and so is removing a custom provider while a model in use is one of its own. The admin chooses another model first.

### Choosing models

- **The list comes from the provider.** `ai.model.list` reads it with the key, then adds the name, price, and limits Dipper knows. When the provider gives no list, it says why and shows the models Dipper knows. A model that isn't listed can be typed by name.
- **A model Dipper doesn't know needs its price,** per million tokens, since the limits below count with it. It is saved with the provider. A server the client runs itself can cost 0.
- **`ai.models.set`** chooses the primary and fast models, whether simple conversations go to the fast one, how long each thinks, and whether [chat is on at all](#turning-chat-off). Models come only from a provider that is ready: it has a key, or takes none. Choosing the first primary model turns chat on. It works on the page, in chat, where it always asks, and on the developer profile of [external MCP](external-mcp.md#profiles).
- **Try it** asks a model one tiny question and says how fast it answered and what it cost, which counts toward the month.
- **The rest of `models`,** such as the backup model and the router's numbers, is changed with `settings.set`, by admins. It never turns chat on, and a backup model needs a provider that is ready, a known price, and the same host limit.
- **No restart.** Models, addresses, and keys are read again at the next message, routine, or summary. A run under way finishes. A conversation keeps the model it has, so a new primary model is for new conversations. One whose model can no longer answer, since its provider or key is gone, moves to the primary model at its next message.
- **A server started with `--model`** runs on that model until whoever hosts Dipper removes the flag, and the page says so.

### Turning chat off

An admin can turn AI chat off for the whole workspace, and on again, without losing models, keys or limits. It is `models.enabled: false` in `dipper.config.yaml`, set by `ai.models.set` and committed as the admin. Left out, chat is on.

- **What stops.** No new message, answer, [routine](routines.md), or app summary starts, for anyone, in any open conversation, without a restart. An answer already under way finishes, and its person can still stop it. A chat panel that is open stays to read until it is closed, and says why it takes no message. Everything that needs no AI goes on.
- **What is kept.** Conversations, routines, models, keys and limits. They come back when chat is on again. A routine whose time passed in the last week then runs once, however many times it missed. A one-off more than a week late is paused with that reason.
- **Off stays off.** Choosing models or entering keys while chat is off doesn't turn it on. Turning it on needs a chosen model, which a workspace that turned it off has.
- **Admins can still try a model** while chat is off.
- **It isn't leaving the host's key.** Off or on, the [caps](#caps) hold as they are: turning chat off frees no limit held for the host.
- **A server started with `--model`** keeps answering. Like the other choices, the switch counts once the server is started without one.
- **Who.** An admin, on the page, where turning off asks first and turning on doesn't, in chat, where both ask, with the command line, or on the developer profile of [external MCP](external-mcp.md#profiles). Chat that is off can't turn itself on. A routine can't do either.

### Routing the first message

A client can send simple conversations to a cheaper model. Routing is on when `models.fast` or `models.router` is set, `router.sample_rate` isn't 0, the stack has a TypeSafe key, and the server wasn't started with an explicit `--model`. An admin turns it on and off on the page, and off writes a `sample_rate` of 0, so the fast model still writes summaries. Otherwise it is off, and a new conversation runs on the primary model, or on the `--model` the server was started with. Turning routing off doesn't move a conversation already routed to the fast model.

- **One decision per conversation.** On the first message of a conversation that holds nothing yet, Dipper asks Jev, TypeSafe's yes/no decision model, whether the message needs complex or high-stakes analysis, modeling or engineering work. At or above `router.threshold` (default 0.5) the conversation runs on the primary model, and below it on the fast one. The choice holds for the rest of the conversation, so the provider's prompt cache stays warm.
- **It stays on the primary model when in doubt:** when the message is empty or too long to judge, when it carries an image the fast model can't read, when Jev gives no answer, or when the fast model's host key is used up. When only the primary model's is, a first message goes to the fast one without asking Jev.
- **`router.sample_rate`** (default 1) is the share of new conversations that are routed, and 0 turns routing off. The rest stay on the primary model as a comparison group. A conversation that already holds something is never routed: one that began before routing was turned on, or one whose first message a [phrase](agent-runtime.md#phrases) answered without the model.
- **The fast model** is `models.fast`, or Dipper's default fast model when only `models.router` is set. A conversation sent to the fast model starts at `models.fast_thinking`, or at the usual default without it, adjusted to a level the model supports, unless the person already chose a level. One on the primary model keeps `models.thinking`. A server `--thinking` value takes precedence over both.
- **Traces** record each conversation's group, the model it ran on, the primary model as the baseline, and Jev's probability when Jev was asked, so the two groups can be compared on cost and answer feedback.
- Routing doesn't change what is counted: a run costs what its model costs.

### Why the subscription stays on my machine

ChatGPT and Claude plans can't power a service for other people:

- OpenAI's Sign in with ChatGPT terms (effective Nov 4, 2026) forbid using one person's ChatGPT plan to fulfill another person's requests. They also require stored sign-in tokens to stay local and under the person's control, not in a remote or managed environment ([terms](https://openai.com/policies/sign-in-with-chatgpt-terms/)).
- Anthropic forbids routing requests through Claude Free, Pro, Max, or Ultra plan credentials in third-party products ([Claude Code legal page](https://code.claude.com/docs/en/legal-and-compliance)).

Today Dipper uses my subscription only in local development, where I'm the only person asking. The [Personal AI proposal](personal-ai.md) keeps personal credentials off the workspace server. It would let each authorized person run Dipper's agent on their own computer using their own eligible ChatGPT plan, subject to provider and client approval. The usage and caps below describe today's hosted chat.


A [dynamic summary](apps.md#dynamic-summaries) on an app runs on the fast model: `models.fast`, or Dipper's default fast model without it. In local development on my subscription, where that default isn't available, it uses a fast model from the subscription's catalog, or the primary model. Like a [routine](routines.md), a summary can run with nobody asking, on its schedule.

## Measuring use

- Pi Durable keeps token and cost totals for each conversation in its `pi.usage` document, priced from pi-ai's catalog of AI models, or from the price an admin entered for a model the catalog lacks. Failed and retried attempts count.
- An [@Dipper reply](inbox.md#group-threads) in Inbox uses one model call that can use none of Dipper's tools, or two when the first answer has the wrong shape. Dipper checks limits before each and records each in the ledger for the person who asked. A routine started by a message uses its owner's normal allowance.
- [AI columns](functions.md#ai-columns) use the same kind of call, one or two for each `ai.ask`, for the person who asked. They count toward the same limits as chat.
- A dynamic summary isn't a conversation, so it has no `pi.usage` document. Dipper prices its answer the same way and adds it straight to the ledger, for the person it ran as: the app's owner in the background, or whoever opened the view.
- After each run, Dipper adds the run's cost to a usage ledger in the stack's Postgres, by client, person, surface (chat), and month in the client's time zone.
- The unit is AI model cost in US dollars at list price, not tokens, so moving between a cheap and an expensive AI model is counted fairly.
- Questions asked in Claude or ChatGPT through the [external MCP](external-mcp.md) use the person's own Claude or ChatGPT plan and cost nothing here.

## Caps

Each client has monthly amounts in `dipper.config.yaml`, in US dollars. Each is optional, and one left out means no limit. An admin sets the limits in Dipper with `usage.limits.set`, on the page, in chat, where it always asks, or on the developer profile of external MCP.

- **Fair use** (`fair_use`). Use above it keeps working and is recorded as overage for that month. A warning goes in the server's log at 80% and at 100%. Client admins see the month's use and any overage on the Usage page. Only I change it, with `settings.set`, as the support account or with the CLI on the host's machine.
- **The workspace's limit** (`ceiling`). At the limit, new in-app chat runs stop for everyone until the next month or until an admin raises it. The agent says so in plain words. Dynamic summaries stop being rewritten too and keep showing their last text, and [routines](routines.md#schedule-and-guardrails) skip their runs. The rest of an app and the external MCP keep working, since they don't use AI model tokens. The workspace's limit can be below fair use.
- **Each person's limit** (`per_person`). At it, the same stops for that person alone: their chat runs, their routines, and the summaries written as them. One person can have a limit of their own under `people`, higher or lower than everyone's.
- **The host's limit** (`DIPPER_AI_HOST_LIMIT`, in the server's environment, never in the client repo). US dollars a month for all host keys together, or `none`. At it, runs on a host key stop: chat, routines, summaries, and followed runs. Runs on the workspace's own key go on, and adding one lets the next message through with no restart. The server logs 80% and 100%.
- **Whose key counts.** Each ledger row says whether a host key was used. A key saved or removed during a run doesn't turn the host's spend into the workspace's, and a run that started on the workspace's key asks the host's limit before it goes on with the host's.
- **Who raises the workspace's limit.** An admin does, freely, when no model in use runs on a host key, or when the host has set a limit or `none`. While the host hasn't decided and a model in use runs on a host key, an admin can lower it or set a first one, but not raise or clear it. Going back to a host key under a higher limit than it last had is refused too.
- **The workspace's limit stays with the host key.** While the host hasn't decided, the workspace's limit as it last was on a host key holds for every request on one, whatever models are in use now and however far the limit went up since. Once the month's spend reaches it, that key counts as used up: a conversation still on it goes on with the regular model if that one can run, and otherwise is refused as at the host's limit, as are a routine, a summary, and Try it. If Dipper can't read what that limit was, nothing runs on a host key.
- **0 means no AI use,** for the workspace, for a person, or on host keys.
- **When several are reached,** the message names the workspace's, then the host's, then the person's, since raising a later one alone wouldn't help. It never says an amount.
- **A limit counts as soon as it is saved.** One below what is already spent stops new runs at once. A run under way finishes, so spend can pass a limit by what that run costs.
- **People who leave** lose their own limit the next time an admin changes one.
- **A stopped request counts.** Most providers say what an answer used only at its end. On a host key, one that is stopped or cut off counts as about its size: the text sent and the answer so far. That holds before any answer shows too, and for the summary Dipper makes of a long conversation. Each counts once.
- **What isn't counted:** TypeSafe's charges for Jev, and a server that reports no token use, which is recorded as $0.
- **Runaway guard.** A single run stops after 25 turns and reports that it stopped, so one looping conversation can't use up the month.
- `usage.status` (read) shows the month so far to admins and me, with each person's spend and limit, the spend on host keys, the host limit, and whether an admin may raise the workspace's. Anyone else sees only their own.
