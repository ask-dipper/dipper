# AI models and usage

Which AI models run the in-app agent, and how their use is measured and capped for each client.

## AI models

Pi Durable gets AI models from pi-ai, so an AI model is a `provider/model` name and switching providers is a config change.

- **While building, on my own machine:** my ChatGPT subscription, through pi-ai's OpenAI Codex provider. It costs nothing extra while I build Dipper and test it against made-up data.
- I pick each client's primary AI model from the first brand's cost per session, answer feedback, and an [evals](evals.md) report.

```yaml
# acme-dipper/dipper.config.yaml (excerpt)
models: { primary: fireworks/deepseek-<version>, fallback: anthropic/claude-<version>, thinking: high }
usage: { fair_use: 50, ceiling: 150 }   # AI model cost in USD per month
```

`models.thinking` sets the default for new chats (off, minimal, low, medium, high, xhigh, or max). A server `--thinking` value takes precedence; without either, the default is high. Dipper adjusts it to a level supported by the conversation’s model. A model without reasoning has no picker. The setting does not select a fallback model. Deeper thinking can spend the monthly allowance sooner. The same fair-use accounting and ceiling apply regardless of thinking level or speed.

### Why the subscription stays on my machine

ChatGPT and Claude plans can't power a service for other people:

- OpenAI's Sign in with ChatGPT terms (effective Nov 4, 2026) forbid using one person's ChatGPT plan to fulfill another person's requests. They also require stored sign-in tokens to stay local and under the person's control, not in a remote or managed environment ([terms](https://openai.com/policies/sign-in-with-chatgpt-terms/)).
- Anthropic forbids routing requests through Claude Free, Pro, Max, or Ultra plan credentials in third-party products ([Claude Code legal page](https://code.claude.com/docs/en/legal-and-compliance)).

Today Dipper uses my subscription only in local development, where I'm the only person asking. The [Personal AI proposal](personal-ai.md) keeps personal credentials off the workspace server. It would let each authorized person run Dipper's agent on their own computer using their own eligible ChatGPT plan, subject to provider and client approval. The usage and caps below describe today's hosted chat.

The proposed [object overviews](context.md#overviews-and-cost) need no model for the factual view. If enabled, optional prose uses a lower-cost model, counts toward the same client's limits and stops at the ceiling. Opening the page must still work.

## Measuring use

- Pi Durable keeps token and cost totals for each conversation in its `pi.usage` document, priced from pi-ai's catalog of AI models. Failed and retried attempts count.
- After each run, Dipper adds the run's cost to a usage ledger in the stack's Postgres, by client, person, surface (chat), and month in the client's time zone.
- The unit is AI model cost in US dollars at list price, not tokens, so moving between a cheap and an expensive AI model is counted fairly.
- Questions asked in Claude or ChatGPT through the [external MCP](external-mcp.md) use the person's own Claude or ChatGPT plan and cost nothing here.

## Caps

Each client has two monthly amounts in `dipper.config.yaml`:

- **Fair use.** Use above it keeps working and is recorded as overage for that month. A warning goes in the server's log at 80% and at 100%. Client admins see the month's use and any overage on a Usage page.
- **Ceiling.** At the ceiling, new in-app chat runs stop until the next month or until I raise it. The agent says so in plain words. Apps and the external MCP keep working, since they don't use AI model tokens.
- **Runaway guard.** A single run stops after 25 turns and reports that it stopped, so one looping conversation can't use up the month.
- `usage.status` (read) shows the month so far to admins and me.
