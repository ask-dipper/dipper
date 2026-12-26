# Business context

Today the agent knows a brand through three kinds of written context, each a file in the client repo, so everything it relies on can be read, reviewed, and undone. The shipped agent has no automatic memory: the agent never stores what it learns in a conversation on its own.

| Kind | What it says | Where it lives |
|---|---|---|
| Definitions | "This word means this number" | The Cube model, `model/dimensions.yml`, and `terms.yml` ([metrics](metrics.md)) |
| Events | "This happened, or will happen, on these dates" | `events.yaml` (below) |
| Brand context | "This is the brand, and how its team talks about it" | `context.md` (below) |

## Events

Events are the things a person would mark on a chart: a sale, a launch, a price change, an outage, press coverage. They let the agent answer "what happened around March 3?" and let charts and statistics line numbers up with what the brand did.

```yaml
# acme-dipper/events.yaml
- id: bfcm-2026
  type: promotion
  title: Black Friday sale, 25% off sitewide
  dates: { start: 2026-11-24, end: 2026-12-01 }
  scope: { sales_channel: [Online store] }
  added: { by: maya@acme.com, at: 2026-11-20 }
- id: spring-launch
  type: launch
  title: Spring collection launch
  dates: { start: 2027-03-02 }
  link: https://acme.com/blogs/news/spring
  added: { by: sam@acme.com, at: 2027-02-10 }
```

- **Types:** `promotion`, `launch`, `price_change`, `outage`, `press`, and `other`. The type decides the event's marker on charts and lets the agent filter by kind.
- **Dates** are a single day or a range, in the client's time zone. Future dates are allowed, so a planned sale is an event too, and comparisons can use it.
- **Scope** is optional and names values of shared dimensions ([metrics](metrics.md#dimensions)), so a wholesale price change isn't offered as context for an online dip. Validation checks that each dimension and value exists. An event without a scope applies to the whole brand.
- **Who.** Editors add, change, and remove events from the chat or the CLI, with no approval, like terms, since an event changes no number (`event.list`, `event.preview`, `event.publish`, `event.remove`). Each change commits like a publish. Viewers can read every event their groups allow.
- **Access.** An event can name groups with the same `access` field as an app ([access](access.md#what-groups-and-scopes-control)), for something like an unannounced launch. Without it, everyone can see the event.
- **Read from the file.** Chart markers and the agent read `events.yaml` through `event.list`, so a new event shows at once.
- **Starter kit:** no events. A new brand starts with an empty file.

### What uses them

- **Charts.** Line, bar, and stacked bar charts over time in apps and chat can mark events in range, with the title on hover. Pointing at a marker opens the chart's tooltip for that bucket with its events listed, as scrubbing to it does. The tooltip also lists events close by under **Nearby**, with their dates, and the chart draws those markers darker: events one bucket away, or on a crowded chart within a marker's width. It says only that an event is near, never that it caused a change. A tooltip lists up to three events and counts the rest; selecting a point on a line [to ask about it](chat.md#ask-about-a-bar-or-a-line-point) lists them all, with their links. Tapping a marker shows its events too, and with a keyboard the markers are one tab stop with arrow keys between them. When several events fall in one bucket, the marker shows their count, and hovering it fans them out below the marker, each with its own title. Each component turns markers on or off, and they're off by default where a chart has no time axis.
- **Functions.** The agent checks events for the periods a [function](statistics.md) finds unusual, and queries an event's dates to compare it with another, such as this year's Black Friday sale against last year's.
- **The agent** reads events in the date range it's looking at. Its instructions say an event coincided with a change, never that it caused one, since a function never shows a cause either.
- **External MCP** returns events through `run_read_command`, so Claude and ChatGPT see the same context.

## Brand context

`context.md` is a short Markdown file that every agent reads at the start of every conversation: who the brand is, what it sells, its seasons, its channels, and how its team talks about the business.

```markdown
<!-- acme-dipper/context.md -->
Acme sells outdoor apparel online and through about 40 wholesale stockists.
Most revenue comes in October through December. "The drop" means the monthly
limited release on the first Thursday. The team says "DTC" for the online store.
```

- **Who.** Admins edit it by asking the agent, which drafts the change for them to publish. Each change commits like a publish.
- **No numbers Dipper can calculate.** A share of revenue or an average order value written here goes stale and competes with queries. Validation warns about percentages and amounts, and the agent's instructions say queries win when they disagree with the file.
- **Size.** At most about 1,000 words, so it stays cheap to send with every turn and stays readable. It changes rarely, so the AI model provider's prompt cache keeps most of its cost away.
- **Everywhere.** The in-app agent and the external MCP's instructions all include it, so Claude and ChatGPT start from the same premise.
- **Untrusted content rules** still apply: the file comes from the brand's admins, but it never overrides Dipper's own instructions ([agent runtime](agent-runtime.md#untrusted-content)).

## Corrections become proposals

When a person corrects the agent ("when I say sales, I mean net revenue"), the agent doesn't remember it quietly. It proposes a change to the right file: a term, an event, or `context.md`. The proposal follows that file's rules ([metrics](metrics.md#who-changes-what)), so every lasting change is a commit someone can see.

## Not memory

- **Past conversations:** nothing from them enters a new conversation unless the person brings it in.
- **Personal preferences**, such as "I only look at the US store," aren't kept. The one exception is [how technical Dipper talks](chat.md#how-technical-it-talks), which the person sets themselves.
