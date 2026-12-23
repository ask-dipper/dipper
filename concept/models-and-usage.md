# AI models and usage

Which AI models run the in-app agent, and how their use is measured and capped for each client.

## AI models

Pi Durable gets AI models from pi-ai, so an AI model is a `provider/model` name and switching providers is a config change.

- **While building, on my own machine:** my ChatGPT subscription, through pi-ai's OpenAI Codex provider. It costs nothing extra while I build Dipper and test it against made-up data.
- I pick each client's primary AI model from the first brand's cost per session, answer feedback, and an [evals](evals.md) report.

```yaml
# acme-dipper/dipper.config.yaml (excerpt)
models:
  primary: fireworks/deepseek-<version>
  fast: openai/gpt-<version>              # optional: a cheaper model for simple chats and summaries
  fallback: anthropic/claude-<version>
  thinking: high
  # fast_thinking: medium                 # optional: leave out to follow thinking; set only to run the fast model at a different level
  router: { sample_rate: 1, threshold: 0.5 }
usage: { fair_use: 50, ceiling: 150 }   # AI model cost in USD per month
```

`models.thinking` sets the default for new chats (off, minimal, low, medium, high, xhigh, or max). A server `--thinking` value takes precedence; without either, the default is high. Dipper adjusts it to a level supported by the conversation’s model. A model without reasoning has no picker. The setting does not select a fallback model. Deeper thinking can spend the monthly allowance sooner. The same fair-use accounting and ceiling apply regardless of thinking level or speed.

`models.primary` is optional. A `models` block without it runs on Dipper's default primary model, which the code names.

### Setting up chat

An admin sets up the workspace's chat in [Settings → AI chat](settings.md#workspace), without a restart: they save an AI provider's API key, choose the AI model, test the two together, and turn chat on. An operator can still do all of it with `dipper.config.yaml` and the server's settings.

- **Providers.** OpenAI, Anthropic, OpenRouter, and Fireworks, which need only an API key. Others, such as Amazon Bedrock, need an operator.
- **Keys** are kept in `ai/keys.json` in the stack's data folder, which only Dipper's account on the server can read. The file isn't encrypted. Keys never reach git, logs, chat, or a browser. Saving one takes the admin's own sign-in. A saved key wins over one in the server's settings, and a new or removed key counts from the next request. Removing it here doesn't revoke it at the provider.
- **The model and the switch** are `models.primary` and `models.enabled` in `dipper.config.yaml`, committed as the admin. `models.enabled` is on when left out. Turning chat off, or changing the model, ends answers in progress. While chat is off, conversations are hidden but kept, and routines and dynamic summaries don't run. A conversation keeps the model it started with.
- **Testing** sends one short message. The page gives its price first, and the cost counts toward the month. A failed test says only what kind of failure it was, because a provider’s reply can quote the key. The chat hides a key a provider quotes there too. Testing isn't required.
- **One provider is enough.** When the fast model's provider has no key, the primary model does its work, which can cost more.
- **When chat is off,** Ask stays in the top bar and says why. An admin gets a link to the setup, and everyone else sees which admins can help.
- **What decides elsewhere.** On a server started with `--model` or a developer's own sign-in, the page shows the model and can't change it.
- The agent and the external MCP can't reach these commands (`ai.get`, `ai.key.set`, `ai.key.remove`, `ai.test`, `ai.set`): the agent never changes what it runs on.

This is chat the workspace pays for. A developer's own ChatGPT plan is separate and [stays on their machine](#why-the-subscription-stays-on-my-machine). The page explains how to use it from a Mac, and refuses a personal sign-in token pasted as a key.

### Routing the first message

A client can send simple conversations to a cheaper model. Routing is on when `models.fast` or `models.router` is set, the stack has a TypeSafe key, and the server wasn't started with an explicit `--model`. Otherwise it is off, and a new conversation runs on the primary model, or on the `--model` the server was started with. Turning routing off doesn't move a conversation already routed to the fast model.

- **One decision per conversation.** On the first message of a conversation that holds nothing yet, Dipper asks Jev, TypeSafe's yes/no decision model, whether the message needs complex or high-stakes analysis, modeling or engineering work. At or above `router.threshold` (default 0.5) the conversation runs on the primary model, and below it on the fast one. The choice holds for the rest of the conversation, so the provider's prompt cache stays warm.
- **It stays on the primary model when in doubt:** when the message is empty or too long to judge, when it carries an image the fast model can't read, or when Jev gives no answer.
- **`router.sample_rate`** (default 1) is the share of new conversations that are routed. The rest stay on the primary model as a comparison group. A conversation that already holds something is never routed: one that began before routing was turned on, or one whose first message a [phrase](agent-runtime.md#phrases) answered without the model.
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

- Pi Durable keeps token and cost totals for each conversation in its `pi.usage` document, priced from pi-ai's catalog of AI models. Failed and retried attempts count.
- A dynamic summary isn't a conversation, so it has no `pi.usage` document. Dipper prices its answer from the same catalog and adds it straight to the ledger, for the person it ran as: the app's owner in the background, or whoever opened the view.
- After each run, Dipper adds the run's cost to a usage ledger in the stack's Postgres, by client, person, surface (chat), and month in the client's time zone.
- The unit is AI model cost in US dollars at list price, not tokens, so moving between a cheap and an expensive AI model is counted fairly.
- Questions asked in Claude or ChatGPT through the [external MCP](external-mcp.md) use the person's own Claude or ChatGPT plan and cost nothing here.

## Caps

Each client has two monthly amounts in `dipper.config.yaml`:

- **Fair use.** Use above it keeps working and is recorded as overage for that month. A warning goes in the server's log at 80% and at 100%. Client admins see the month's use and any overage on a Usage page.
- **Ceiling.** At the ceiling, new in-app chat runs stop until the next month or until I raise it. The agent says so in plain words. Dynamic summaries stop being rewritten too and keep showing their last text. The rest of an app and the external MCP keep working, since they don't use AI model tokens.
- **Runaway guard.** A single run stops after 25 turns and reports that it stopped, so one looping conversation can't use up the month.
- `usage.status` (read) shows the month so far to admins and me.
