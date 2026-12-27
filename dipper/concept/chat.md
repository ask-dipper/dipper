# Chat

There is no separate Analyze view. A chat button sits on every page, including the home page.

- **Popup.** Chat opens over the bottom right of the page without resizing it. Drag the top grip to move it, or focus the grip and press Enter to switch sides. The popup adjusts its height to fit the window. Drag the left edge or focus it and use the left and right arrow keys to change the width. The browser remembers the width. Width starts at 460 pixels (520 above a spreadsheet), between 320 and 960 pixels and never more than 60% of the window. Below 640 pixels wide, chat fills the page with no size toggle. Widen the window to see the popup again.
- **Expand** turns the panel into a full-page view of the same conversation, for wide tables or answers with several charts. Its column takes two thirds of the window, and never less than 48rem, while the agent's prose stops at 48rem so its lines stay readable. The page under it holds still, so the conversation is the one thing that scrolls and the top bar stays at the top of the window. A table wider than its card scrolls sideways inside the card, in the popup too. When the agent opens a page, or the person goes to another page, while the chat is a full page, the popup returns so the new page is visible.
- **Conversation sidebar.** At 680 pixels wide or more, as a popup or a full page, the chat shows the person's conversations in a list on its left, in place of the Recent menu. It has the same marks and actions, groups them under Today, Yesterday and Earlier, and has a box that finds one by its name. Someone with recurring routines can show only those. A button in the header hides the list and brings Recent back, and the browser remembers that choice. A live preview beside the chat takes the sidebar's place. New chat stays in the header at every width.
- **Only the person expands it.** Nothing Dipper does makes the chat a full page: not a skill, a wide answer, or New app. Where there is room, chat opens as a popup and stays that size until the person presses Expand or the keys.
- **Built from** shadcn's AI Elements patterns (Chat, Message, Message Scroller, Prompt Input, Tool), copied into the UI like other shadcn components. Vercel's older `ai-elements` package is deprecated and isn't used.
- **Context.** The chat receives the page the person is on, by its title and address, on every page, such as Metrics with the metric shown or a section of Settings; on an app, also the open hub, app, current input values, and selected component. Each message carries it, and the AI model is sent it again only when it changes, so each new page reaches the agent once. Each component has an "Ask about this" action, and people can @-mention components and more ([mentions](#mentions)).
- **The person's own messages** sit on a pale wash of their accent color ([settings](settings.md)), a little stronger in dark mode, with the usual text color. The agent's answers stay on plain cards, so the two tell apart at a glance.
- When the agent refers to a component on the page, Dipper scrolls it into view and highlights it. The words that refer to it light up in the accent color for as long as the highlight stays, a few seconds, and several references take turns in the order they were written.

## Automatic reasoning

When the workspace [routes the first message](models-and-usage.md#routing-the-first-message), the router chooses the regular or fast model for the conversation. Chat uses the workspace default for that model, adjusted to a supported level. People have no per-conversation reasoning or provider speed setting. [Usage limits](models-and-usage.md#caps) still apply.

The agent can use `set_thinking` to raise or lower reasoning for the rest of a turn. The next user message that reaches the model restores the default. Routine runs leave the level alone.

## Ask about a bar or a line point

On a published app, select a bar or a dated point on a line. Choose what to ask to open chat with a removable chip in the ask box:

- **Explain this** drafts a question about the difference from the comparison period when the value has one, and otherwise about the dates around it or the chart's other bars.
- **Break this down** drafts a request to split the value by its most telling dimensions. A derived dataset doesn't offer it, since its rows may have no dimension left to split by.
- **Ask a question** leaves the words to the person.

The draft is plain text to edit, and nothing is sent. Choosing again replaces a draft the person hasn't touched and never replaces their own words. The words come from the chart's own data, with no setting on the chart and no AI model call. When several lines have values at the selected date, the one nearest the pointer is picked, and the others are listed to pick instead. The app's filters stay as they were, and a selection closes when the chart's data or filters change under it. **Ask about this** still adds the whole component. A question can carry both chips.

- **Bars.** Select one metric and a category or date bucket. With a keyboard, focus the chart, move between bars with the arrow keys, which shows each one's tooltip, and press Enter. The chip names the selection and its period, and the question carries the bar's value and its comparison. Bars that overlap under one label can't be selected.
- **Lines.** Select a visible numeric point in a date bucket on the current or comparison line. With a keyboard, use Left and Right to inspect dates, Home and End for the first and last, and Escape to return to the chart. The chip names the metric, any split, the date and the displayed value. The question carries that point's bucket and period, and the matching value, bucket and dates on the other line when present. Use the selected bucket for the question. Verify displayed values with a query before explaining a change.

The question keeps the app, component, dataset, metric, categories, inputs and resolved dates behind the selection. An April Paid Search bar stays about April Paid Search after the app moves to May. Queries run with the person's current data access. A selection grants no access to underlying records.

Bars and dated line charts qualify on both Cube-backed and derived datasets. For a derived dataset, match the selected result period, raw categories and exact date value to one output row and verify the selected column there. Do not treat output columns as Cube members. The action is unavailable in draft previews and edit mode, on area charts, undated lines and table cells, or where a filter uses a date input bound without reporting its resolved date. Skip missing, clipped and ambiguous points.

## Ask about a driver-tree node

Hover or select a ready, authored node on a published app's driver tree to reveal **Ask about this** in the card header. Choosing it opens the chat and adds a removable chip to the ask box naming the node, any subtitle, and its resolved period—without sending a message or changing the app's filters. As with bars, the ask box can hold a node's chip alongside a component's chip, and the selection stays frozen to the node's dataset, measure, tree path, parent relation, period dates, and inputs even if the person changes the app before sending. Queries still run with the person's current data access.

Both Cube-backed and derived datasets are supported on authored nodes, subject to the same resolved-date check as bars when a Cube dataset uses date input bounds in filters. The action is unavailable on draft previews, failed or restricted nodes, synthetic `Other` rollups, and ad-hoc dimension split slices.

## Mentions

Typing @ in the ask box names something exactly, so the agent never has to guess which one the person meant, as with two apps that share words.

- **The @ menu** lists, in order, the open app's components, then apps, hubs, metrics and Dipper's own pages (Inbox, Home, Apps, Metrics, Settings, Data health, Alerts) the person can open, up to five of each kind but components, each with its icon and the word for its kind, and for a metric its area, such as "Metric in Sales": an app's or a hub's own icon in its own color, a metric's icon, the page's icon from the menus, and one icon for a component, so people tell them apart at a glance. It narrows as the person types a title or an id, spaces included, and closes when nothing matches or a space follows the @. The apps and hubs load when the chat does.
- **A pick becomes a chip** with the same icon, sent as a tag: `[Weekly sales](app:weekly-sales)`, `[Sales](hub:sales)`, `[Data health](page:data-health)`, or `[Revenue by week](component:by_week)`. A metric picked here is the same chip and tag a "Did you mean" choice makes ([metric names while typing](#metric-names-while-typing)).
- **The agent reads a tag as the exact pick.** Its instructions say an app, hub, or page tag names that one by its ID, which `view.open` takes as it is, and a component tag names a component of the open app. It doesn't ask which one the person meant.
- **The conversation shows each mention as a chip:** a metric with its card, a component by its title, and an app, a hub, or a page as a link that opens it.

## Three kinds of agent action

Each is shown differently:

1. **Answer.** A chart or table appears in the chat.
2. **Change the view or the page.** The agent sets inputs or hub filters on the page being viewed, or opens another app, the Apps page with a search, or a metric on the Metrics page, with `view.open` ([commands](commands.md)). It applies at once, only changes the URL, and the back button undoes it. The chat stays open. The agent's view changes go through the same module as people's own input changes, so Copy link, exports, and Back treat both the same. Viewers can do this, since it changes nothing for anyone else. "Show me last quarter" is always this kind and never creates a draft, and so is "is there an app with good weekly sales?", which opens the app.
3. **Edit an app.** Always goes to a draft, shown by a Draft mark after the app's name, with Review and a Publish button that says how many changes it sends ("Publish 3 changes") at the end of the heading. Editors only. When the agent creates an app, its draft opens at once, so the person watches it take shape without looking for it. Opening it publishes nothing.

## Starters

An empty chat lists up to three starters under its greeting. Each shows one thing the chat can do, so a new person learns it by trying. The greeting says that choosing one sends it as their message.

- **Chosen by the page and the role.** With no app open: one that opens an app, one that asks for a number, and a choice of onboarding, exploring available data, running a skill or "Anything unusual this week?". On an app: one about the app, one that shows another period if the app has a date input, "I'd like to make a change to this app" for editors, one about a component, one that runs a skill, and "Anything unusual this week?". An empty chat lists the first three that apply.
- **Named after the person's own things.** Where it can, a starter names one: "Open Weekly sales and tell me how things are going" names one of the person's pinned or recent apps, or any app they can see when they have neither. "Tell me how Weekly sales is going" names the open app, `Explain "Revenue by week"` one of its components that has a title, and "Show me last quarter" a period other than the one the app shows. "What was Net revenue last week?" names a metric one of the person's apps reads, or any metric that isn't a target when none does. `Run the "Weekly review" skill` runs one of the skills the person can run, and sends "/weekly-review" as the ask box's / menu does ([skills](skills.md#how-they-run)). Without an app to name, offer "Help me get started with Dipper". Without a metric, offer "What data can I ask about?".
- **Picked at random.** Each empty chat picks which app, component, period, metric, and skill to name. The names stay put while that chat is open, and a new chat picks again.
- Starters that name a draft or an event come later.
- Starters show only while the conversation has no message. Home's ask box has none.
- **`/new` starts a new chat.** In the chat panel, the `/` menu lists `/new` above the skills, and sending exactly `/new` discards the current draft, including images, and starts a fresh conversation instead of sending anything to the agent. `/new` followed by other words is an ordinary message. Home's ask box always asks in a new conversation, so it has no `/new`.

## Next steps

Under the newest reply, once it has ended and has shown a chart, a table, or a number since the person last wrote, a few buttons say what they can do with it. Each sends fixed words, as a starter does.

- **Alert me** sends "Alert me when this changes. Ask me what to watch for."
- **Repeat this…** sends "Run this again on a schedule. Ask me how often." It names no cadence: the agent asks, as for any [routine](routines.md).
- **Keep as an analysis**, for developers and editors with the [`warehouse` scope](access.md#warehouse-access), sends "Keep this as an analysis I can rerun." The agent rebuilds the answer's queries and scripts as the steps of an [analysis](analyses.md), runs them and checks them against the answer.
- **Save as a skill**, for admins and developers, who write [skills](skills.md#who-writes-them), sends "Save this as a skill."
- Which buttons show is a rule on the conversation and the person's role. No AI model chooses them. Add to app stays in the answer's "⋯" menu.

## Answers

A Sankey answer needs a modeled dataset of observed adjacent transitions, not just stage totals.

- Each answer shows the chart, an "as of" time, and a "…" menu. The menu starts with one plain-language line describing the query, such as "Net revenue by week, last 8 weeks, all channels."
- A table in an answer, or a chart viewed as a table, is as tall as its rows, up to 320 pixels, and its rows scroll past that, so a table of two rows leaves no empty space under them.
- A [shared custom component](custom-components.md#sharing-one) can draw an answer when no built-in one fits. The menu then ends with "Custom component", as its card does in an app.
- The menu holds Add to app, View as table, and Download (CSV or PNG). Thumbs up and down sit under the agent's reply. The card has no Expand button: the panel's makes the chat a full page.
- Results from a [function](functions.md#result) carry a Custom calculation label, which shows on hover and opens to one sentence on how they were worked out, as on [an app's card](datasets.md#function-datasets).
- “Show that as a chart” or “as a table” can draw the rows from an earlier query, function's table, script result, or calculated table in the same conversation. A calculated chart or table is labeled Custom calculation. A table shows an earlier result's own rows, never rows the agent typed, and may be empty. It keeps the numbers, dates, filters, and level of detail as they were; it does not run the calculation again. If the exact rows are not known or a chart would hide values, the agent says so. The selected group and the broader population remain separate and named, with distinct lines or side-by-side bars. These charts stay in the chat and cannot be added to an app.
- "Add to app" asks which app (or a new one), adds the dataset and component to that app's draft, and opens the draft with the new component highlighted. It is named differently from pinning on the home page so the two don't get confused.
- **Questions about the data.** The agent answers directly without searching dashboards first. When the person asks about a dashboard or one of its charts, the agent can read the underlying dataset with the page’s filters.

## How the agent answers

The agent is a colleague who knows the brand's data: it digs into the numbers, and helps people bring data in, shape it, and send it where it's needed. Its instructions open with how it works, before any rule about a command.

- **Answer first.** It leads with the answer and gives as much evidence as the question needs.
- **Take the likely reading.** When a question could mean two things, it picks the reading the page, the conversation, and the brand context point to, answers, and says what it assumed in a few words so the person can redirect it. It [asks](#asking-questions) only when the readings give very different numbers and nothing points to one, before a change that is hard to undo, or when what to build is left open.
- **Ask what to build when it is left open.** When someone asks it to make something without saying what it holds, such as "some segments," what goes in is their choice, not a reading to guess. It suggests a few that fit their data and asks which to make before it drafts any. When they name what they want, it builds it without asking, unless the request and the brand context leave out what decides which rows or numbers it holds, such as the cutoff for "big orders": then it asks only for that. A kind's own rules still say what else to ask, such as who should see a cube.
- **Match the question.** For a lookup, it gives the requested value without starting a wider investigation. For trends or questions about why something changed, it compares like periods, checks relevant events and shows how much different groups contributed. It distinguishes evidence from possible explanations.
- **Say what matters.** It points out stale data, outliers, misleading definitions and conflicting numbers when they affect the answer, and says what it couldn't verify.
- **Reads are free; changes wait.** It reads as much as the answer needs, and anything that changes what others see waits for the person's say ([commands](commands.md)).
- **Plain words for everyone.** It says what the person gets, not what the system does. How technical the words get is [theirs to pick](#how-technical-it-talks).

### How technical it talks

Each person has a level, picked with a slider in Settings → Profile or by asking in chat (`person.fluency.set`). It changes the agent's words and nothing else: what they may see and do stays with their [role](access.md#roles), and warnings, what a change does, and who sees it are said at every level.

| Level | Who it suits | How the agent talks |
| --- | --- | --- |
| Not technical (`plain`) | Someone who wants answers and may not know what SQL is | Everyday words. No SQL, no column names, and the list of plain words for Dipper's own |
| Good with data (`data`) | An analyst who knows SQL, not dbt | Tables, joins, metrics and SQL freely. Never names what sits underneath, such as dbt or Dagster |
| Technical (`technical`) | Someone at home with pipelines and ETL who doesn't build them | General technical terms freely. Explains a tool such as dbt the first time, and offers the exact error |
| Data engineer (`engineer`) | Someone who builds the data stack | The full working words, with file paths and errors quoted exactly |

Until someone picks, a person who builds has Data engineer and everyone else has Not technical. The level holds from the next message, in open conversations and in routines too. It doesn't reach Claude or ChatGPT connected through the [external MCP](external-mcp.md), which talk as their own settings say.

## Asking questions

The agent has an `ask` tool for multiple-choice questions. It asks seldom: the tool's description tells it to take the likely reading and say what it assumed, and to ask only in the cases below. The contract copies the `ask_user_question` Pi extension I use while coding (`@juicesharp/rpiv-ask-user-question`, MIT), which is already TypeBox, so the schema carries over with small changes.

```ts
ask({
  questions: [                                   // 1 to 4, asked together
    {
      header: "Revenue",                         // chip, 16 characters max
      question: "Which revenue do you mean?",
      options: [                                 // 2 to 4
        { label: "Net revenue (Recommended)", description: "After discounts and refunds", metric: "sales.net_revenue" },
        { label: "Gross sales", description: "Before discounts and refunds", metric: "sales.gross_sales" },
      ],
    },
    {
      header: "Channels",
      question: "Which channels should I include?",
      multiSelect: true,
      options: [
        { label: "Online store", description: "Shopify web orders" },
        { label: "Wholesale", description: "B2B orders" },
        { label: "Amazon", description: "Marketplace orders" },
      ],
    },
  ],
})
```

- **Shape.** One to four questions per call, each with a short header, two to four options (label up to 60 characters plus a one-line description), and optional multi-select. Dipper always adds an "Other" choice with a text box, and option labels that collide with it are rejected. A recommended option goes first and ends with "(Recommended)".
- **Dipper's addition:** an option can carry a `metric`, so picking it tags the word in the question. The extension's `preview` field is left out of v1.
- **Answers** come back per question: a picked option, typed text, or the picked set for multi-select, each with an optional note. A partial submit names the questions left blank, so the agent can tell "not decided" from "decided." Answers also go into the transcript as the person's message ("Revenue: Net revenue. Channels: Online store, Amazon."), which is what the agent reads. Dipper's chat shows that message as a record of each question with the choices made, in place of the form.
- **Declining.** If the person types a new message instead, the questions close and the message is the reply.
- **One answer wins.** Several people, devices, or surfaces may see the same questions. The first valid answer settles them, and later answers are refused with "Already answered by Maya." Every answer is parsed against the questions before it's accepted.
- **Durable wait.** The open questions are stored with the conversation in Pi Durable, so a deploy or restart while someone decides loses nothing.
- **When to ask**, from the tool's description:
  - Two reasonable readings would give very different numbers, and nothing on the page, in the conversation, or in the brand context points to one.
  - The person asks it to make something without saying what it holds, such as some segments.
  - The person names something to make but leaves out what decides which rows or numbers it holds, such as the cutoff for big orders.
  - A change would be hard to undo.
  - It's unclear which app, hub, or channel a change or post should go to.
  - Group everything unclear into one call instead of asking back to back.
  - Don't ask about things that are easy to change afterward, such as chart type. Do it, and say how to change it.
- The tool belongs to the in-app agent, not the command registry, because it's a turn in a conversation, not an action on data. External MCP doesn't expose it, since Claude and ChatGPT ask questions their own way.
- Confirmations from `beforeTool` hooks, such as "Publish Weekly sales?", use the same rendering, through AI Elements' Confirmation component. The in-app agent asks one before every write that takes effect straight away, never before a draft edit, and an "Allow" covers that one call ([commands](commands.md)). The conversation's [approval mode](commands.md) says when Dipper skips that question. When Jev is configured, a menu in the chat header lets the person choose Manual or Auto, even before the first message. Otherwise the conversation uses Manual. When Dipper skips the question it marks the step: a small lightning bolt, labeled "Ran without asking", sits beside "View activity" for that reply, and the opened list names the change and why it ran, as in "Ran without asking: Rename Weekly sales". The mark stays on reload.
- **In Dipper's chat,** questions show as tabs labeled by their headers, with buttons for single choice, checkboxes for multi-select, the "Other" text box, and Submit. With several questions, a Next button moves through them and the last one has Submit. A single-choice question answers on one click when it's the only question, or the last one with every earlier question answered; the last one keeps Submit, so it can still be left blank. When the questions appear, the first option has keyboard focus, so Enter answers a permission prompt without a click or Tab; focus stays put while the person is typing in a text box. In a narrow panel, the buttons stack full width. The form is built on shadcn's Questionnaire component, which already handles single choice, multi-select, a typed answer, and skipping.

## Plans

Most asks are one question and one chart. A longer job, such as bringing in a new source or a question that takes several queries, runs over many steps and often several messages, and the person can't tell where it stands. For those the agent writes a plan: the job's steps as a checklist in the chat, which it keeps current.

```ts
plan({
  title: "Bring in your Klaviyo data",
  steps: [                                       // 3 to 12, in the order the work happens
    { text: "Connect to Klaviyo with your key", status: "done" },
    { text: "Load a week of emails to test", status: "running", run: "8f2c…" },
    { text: "Build an emails table", status: "pending" },
  ],
})
```

- **Only for a job of three or more steps.** The tool refuses a shorter plan, and its description, which holds everything the agent is told about plans, says never to plan one question, one chart, or one change. A long investigation plans the same way a pipeline does.
- **Each call replaces the plan.** The agent sends every step each time: before the first step, and whenever one starts, ends, fails, or starts waiting on the person.
- **Five states,** each shown by an icon and, where the icon isn't enough, in words: not started, in progress, done, "Didn't work", and "Waiting on you" for a step that needs the person, such as a key to enter, a choice, or a write to allow. A failed step stays in the plan with the later steps not started.
- **A step that is a real run takes its state from the run.** A step that is one load, build, or check names its run. Dipper reads the run as the person with `run.get` ([data stack](data-stack.md#runs)) and sets the step from it, whatever the agent wrote: in progress while the run is queued or running, done once it succeeded, and failed when it failed or was canceled. A run that succeeded leaves a step the agent marked failed as failed, as when a load ran but brought the wrong rows. The agent is told what changed. A run Dagster doesn't have is refused, and where the run can't be read, as with no Dagster set up, the agent's word stands.
- **It stays true after the agent's turn.** While a step's run is still going, the chat reads it again every few seconds, so the step turns to done or failed by itself. A queued one says "Waiting its turn", with about how long until it starts when Dagster can guess, and links to Data health.
- **Shown once, in the newest reply that changed it.** While the agent works on one reply the plan updates in place. Once the person has written again, the next update draws the plan in the new reply and the earlier copy goes, so the plan follows the conversation down. Its heading counts the steps done, such as "2 of 6 done".
- **One line when every step is done:** the title with "all 6 steps done", which opens to the steps. A finished plan stays where it finished, and the next `plan` call starts a new one.
- **Not a step.** A `plan` call isn't listed under [View activity](#a-run-in-progress), since the plan itself shows it.
- The tool belongs to the in-app agent, not the command registry, as `ask` does: it changes only what the conversation shows. External MCP doesn't expose it.
- A [skill](skills.md) with ordered steps, such as building a pipeline, shows them with a plan.

## Metric names while typing

As someone types a question, Dipper matches words against metric and dimension names and aliases from the Cube model ([metrics](metrics.md)).

- When a word matches several metrics, such as "revenue" matching gross revenue, net revenue, and subscription revenue, a "Did you mean" menu lists them with their one-line definitions. Picking one turns the word into a tagged chip.
- A word that matches exactly one metric or dimension is tagged quietly, with the same highlight the agent's text uses, so people can check it by hovering.
- Choosing in the menu is optional, but the agent never guesses. If someone sends a question with an ambiguous word, `discover` flags it with the candidates, and the agent calls `ask` with them and their one-line definitions. One click tags the word and the agent continues.
- Context counts as choosing. If the question is about a selected component, or the open app shows only one of the candidates, the word isn't ambiguous and the agent doesn't ask.
- A choice holds for the rest of the conversation, so the agent asks once per word.
- Tags in questions use the same format as tags in answers, so the agent receives exactly which metric or dimension was meant.
- Only typed words are tagged. Pasted text stays as it was, with no highlight, menu, or tag, so pasted SQL or code reaches the agent unchanged: a column such as `net_revenue_amount` never becomes a tag. Words typed after a paste are tagged as usual, and `discover` still flags an ambiguous word in pasted text.
- Synonyms live in each measure's and dimension's `aliases` (`aliases: [sales, revenue]`). Matching runs in the browser over the client's names and aliases with core's copy of `cmdk`'s `defaultFilter`, the fuzzy scorer behind shadcn's command menu, so commands rank as the page does.
- A plain text box can't hold chips, so the message box is a Tiptap editor with its Mention extension. The same editor handles @-mentions of components.
- In Claude and ChatGPT, `discover` returns every close match with its definition and flags a word that fits more than one. Its tool description tells the host agent to ask the person then ([external MCP](external-mcp.md)).

## Metric definitions

Metric names in the agent's text are highlighted, and hovering shows their definition.

- The agent tags each metric it mentions with its Cube member, for example `[net revenue](metric:sales.net_revenue)`. Dipper checks every tag against the Cube model and shows unknown tags as plain text. Dipper doesn't guess by matching words, since "revenue" could mean gross or net, which is the confusion the card exists to clear up.
- The card shows the plain-language definition (written once, in the Cube model), whether higher or lower is better, the sources, and the "as of" time. A narrower cut also shows its filter in plain words, such as "Net revenue, online store only" ([metrics](metrics.md#what-uses-them)).
- The same card appears on metric names in governed components, so the chat and apps explain metrics the same way. It opens from a KPI's title and a table's header, which keep their look, with no underline. A table header on a touch screen has no card, since a tap there sorts.
- Agent text renders through Streamdown, which handles half-finished Markdown while it streams. Streamdown removes links with unknown prefixes, so `metric:` and `value:` are added to its `allowedProtocols`, and a custom link component turns them into cards.
- shadcn's Hover Card opens only on mouse hover, so touch screens show the same card in a Popover.

## Numbers

Numbers the agent quotes from a query are tagged too, for example `[$41,200](value:totals/0/sales.net_revenue)`, pointing to a dataset, row, and field in that turn's saved results.

- Hovering shows the metric, the row's dimensions ("September 2026, all channels"), the query line, and the "as of" time.
- Dipper checks that the tagged number matches the stored value, allowing for display rounding. A measure the model marks as stored negative (`meta.negative`), such as discounts, may be quoted without its sign, as in "we gave away $4,285". A tag that doesn't match renders as plain text, the same rule as an unknown metric tag.
- Numbers the agent calculates itself, such as "up 12%", stay untagged in v1.

## Images

A person can paste or drop an image into the message box, such as a screenshot of a chart, and ask about it.

- The box takes PNG, JPEG, WebP, and GIF images, up to four per message. It says when an image is being prepared and waits before sending so it goes with the right message. Each ready image shows above the text with a button to remove it. A message can be images alone.
- The browser shrinks an image before sending it: at most 2000 pixels on its longer side, and a JPEG when it is still large as a PNG. A GIF goes as a still of its first frame. The server refuses an image over 1.5 MB or one whose bytes aren't the type it claims.
- The AI model is sent the images after the message's text. They are something the agent looks at, not a data source: nothing is loaded from them into the lake.
- If the client's AI model can't read images, the box says so and takes none, and the server refuses them too. An image is never dropped silently.
- The person's bubble shows the images. The conversation's history names them by reference, and the server sends each only to the conversation's owner.
- The agent trusts an image as it trusts the person's message, but a screenshot can show text someone else wrote ([untrusted content](agent-runtime.md#untrusted-content)).
- Images are sent and kept like the message's text ([privacy](privacy-and-retention.md#what-reaches-an-ai-model)).

## Screenshots

The agent can take a picture of an app, or one of its components, to see what it actually draws, such as a sparkline that is missing or a card that is empty. The person then needn't take and paste a screenshot themselves.

- **`view.screenshot`** draws the published app, or its draft with `draft: true`, on the server, in the [headless browser](apps.md#headless-rendering), with the person's access and the input values the agent passes, which are usually the page context's. It captures the whole app or one component, at a laptop screen's width, in light mode.
- A picture of the draft lets the agent look at a change before it is published. Only editors can take one.
- An edit to a custom app or a custom component comes back with a picture of the draft, because only a picture says what code draws.
- It doesn't show the person's own window: not the chat popup, and not dark mode. A selected area or group of components isn't supported yet.
- The AI model is sent the picture as an image after the result's text, never its bytes as text. The chat shows the same picture under the step, and it opens full size in a new tab.
- The picture is a JPEG with one pixel for each of the page's, and no larger than an image a person pastes. An app too tall or too large to send fails with a note to capture one component.
- If the client's AI model can't read images, the command fails with a note saying so, and nothing is captured.
- Screenshots are kept and sent like [pasted images](#images): the history names them by reference, and the server sends each only to the conversation's owner.
- A screenshot can show text someone else wrote, such as an app's descriptions, so the agent treats it as a tool result ([untrusted content](agent-runtime.md#untrusted-content)).

## Feedback

Thumbs up and down on every answer, with an optional comment.

- Both go to a review list for me with the conversation, and the feedback box says so before it's sent ([reading conversations](measurement.md#reading-conversations)). Feedback and the review list live in the stack's Postgres, and I read them on the stack with a CLI-only command, `dipper feedback-review`. The list also holds questions the agent couldn't answer with the Cube model. Gaps become Cube model fixes.

- **Gaps.** When the agent has looked and found nothing in the Cube model that answers a question, it files a gap with `report_gap`: one sentence of its own naming what is missing, never the person's words, names, or figures, kept with who asked and the conversation's id. It tells the person what it couldn't answer and what it can answer instead, that the Dipper team knows, and that a developer on their own team can add it. It never files a gap for an unclear question, restricted data, or a failed command. It files none for a developer or a support account either: they [build](access.md#roles), so the agent says what the answer takes in dbt and in the Cube model and offers to do it then, with their say before anything is published. The agent reads the person's role in its prompt, so it doesn't have to look it up.

A developer, admin or [support account](access.md#roles) can ask in chat to send feedback about Dipper, report a bug or suggest a feature. The agent drafts an issue with `feedback.file`. Dipper asks "File this issue with the Dipper team?" and shows the title, body and identifying details: the person's email, conversation ID and, when known, the stack address, client and release. Only with approval does Dipper send it to the team's private GitHub inbox, labeled `feedback`. It attaches no conversation or files. The agent gives the person the issue number. If Dipper can't verify that the repo is private, nothing is filed.

## Home page

[Home](interface.md#home) starts with an ask box and recent conversations, and each person can move or remove either. A conversation or a skill can also have a shortcut there. Asking on Home always starts a new conversation.

## Shared chats

An owner can invite coworkers into a conversation with Dipper. Everyone in it reads the same chat, and each turn runs as whoever sent the message. Sharing shows what was said. It never lends anyone the owner's access.

- **Who sees what.** Everyone in the chat sees all of it, past and future, including numbers and personal data their own access wouldn't show them. That covers the `pii` scope too, and [notes](business-context.md#assembled-context) Dipper read to answer. The invitation says so before it is sent, and that the owner is responsible for what they share.
- **Whose access.** Each turn has the role, groups, scopes and spending limit of the person who sent it. Someone without `pii` who asks for customer emails gets them masked, whoever owns the chat. A [followed run](#a-followed-run) and a scheduled follow-up keep the access of the person who started them, and everyone sees the result. The AI model reads the whole chat on every turn, so a reply can repeat what is already in it.
- **Inviting.** Only the owner invites, and only people in the workspace, by name, email or team. Inviting a team adds the people in it that day. Someone who joins the team later isn't added. A chat holds at most 20 people, the owner included. The invited person gets an [Inbox](inbox.md) item, and the chat shows unread in their Recent menu. Dipper records who invited whom, and when.
- **Whose turn.** Dipper answers one person at a time. A message the same person sends during their turn joins it, as in [any run](#a-run-in-progress), unless an earlier one of theirs still waits. Anyone else's waits in line and then starts its own turn. The chat shows who Dipper is answering and the place of each waiting message, which its sender can take back. One person can have five messages waiting. Only the person whose turn it is, or the owner, can stop a turn.
- **Changes and questions.** Only the person whose message led to a question or a write can answer it. Others see what was asked and whom it waits on. An unanswered one doesn't hold up others' messages. Auto is off from the first invitation on, even after everyone leaves. Dipper opens a page only for the person who asked for it, and reads only that person's page.
- **Leaving.** The owner can remove anyone, and anyone else can leave. Access ends at once: open windows close the chat, what the person asked for stops, their waiting messages go, and their open questions end. Their messages stay under their name. Only the owner can remove the conversation from history, and then everyone loses it.
- **Leaving the workspace.** Someone who leaves the workspace loses its shared chats the same way, within seconds. Removing them through Dipper also takes them out of every chat they were invited to. If that fails, the removal stands and the reply says so. Adding an address through Dipper does the same first, in case someone who had it before was removed by hand, and adds nobody if it can't. So being added again, or being given the address of someone who left, gives back none of those chats. When it is the owner who leaves, the chat becomes read-only for the others.
- **Turning it off.** An admin can turn shared chats off in [Settings](settings.md#workspace), or with the `chat.sharing` setting. Everyone but the owners loses the chats at once, and no one can invite. Turning it on again gives people their chats back.
- **From the command line.** `conversation.invite`, `conversation.people`, `conversation.person.remove` and `conversation.leave` do the same, and `person.list` finds people. It gives any member names, emails and teams, never roles or scopes. An AI model is never offered these commands.

## Conversations

- Each conversation belongs to one person, its owner. No one else can open or find it unless the owner [invites them](#shared-chats).
- A conversation is named after its first message, and the panel's Recent menu lists the person's conversations, newest activity first, with New chat beside it. For a developer, an admin, and the [support account](access.md#roles), the menu also has **Copy conversation ID**, which copies the open conversation's id so they can hand it to whoever looks into a problem. The id opens the conversation for no one else. **Remove from history** asks before hiding the open conversation. It says the conversation cannot be reopened and that its messages and images stay stored ([privacy](privacy-and-retention.md#deleted-conversations)). A new chat starts with no conversation.
- Routine reports, questions and failures arrive in [Inbox](inbox.md#reading-and-answering). Open one to resume its original chat. Each reader of an approval can discuss it privately with Dipper.
- Leaving a page doesn't stop a chat. A dot marks a reply the person hasn't read, on the chat button, in Recent, and on Home's recent conversations, until they open that conversation or write in it.
- An hourglass marks a conversation where Dipper is [waiting on a run](#a-followed-run), in Recent and on Home's recent conversations, until the run ends.
- A recurring [routine](routines.md) keeps one conversation in Recent with a recurring mark, date dividers between runs, collapsed quiet runs that leave the unread dot off, and a header strip for its schedule, pause or resume, Run now, and routine grants; an ordinary conversation with a scheduled one-off shows a pending follow-up bar.
- ⌘J (Ctrl J) opens and closes the chat from any page. ⌘⇧J (Ctrl Shift J) starts a new conversation from any page, opening the chat if it is closed, with the keyboard in the ask box.

### From the command line

Everything the chat panel does with a conversation is a `conversation.*` command ([commands](commands.md)), and the page's own routes only run those commands. So a person at a terminal, or a program of theirs, can hold the same conversation the page shows. The page gets two things in a form of its own, once a command has let the person read them: the live events of a reply, and an image's bytes.

- **One question.** `dipper ask "<text>"` sends a message, waits, and prints the reply as plain text. Files can go along, within the limits of [images](#images) and CSV files.
- **Waiting.** `conversation.wait` holds on until the agent stops working or the time asked for is up, 50 seconds at most, then returns what is new, the open questions with their choices, why a reply ended unfinished, and where to read on from.
- **Answering.** `conversation.answer` answers what the page's cards answer: the agent's own questions, and Dipper's confirmations, with the same choices and the same "first answer wins".
- **Only a person's.** A conversation is its owner's here too. No AI model is offered these commands, in chat, in a code run, or over MCP, since one that could send, answer, or change the approval mode could approve its own changes. A personal API token can't use them.
- **An answer as a file.** `conversation.answer.export` saves a chart or table shown in a conversation as the CSV or PNG its menu downloads. `answer.export` does the same for a query of one's own, with no conversation: it runs what `answer.show` would, and nothing is kept.
- **Where they run.** The running web server holds the conversations and the pages a PNG is drawn on, so the commands answer only through it. A CSV from `answer.export` needs neither.

### A run in progress

- While the agent works, the bird dips beside one italic line naming what it is doing, such as "Querying the data…". The send button becomes Stop. It cancels a first message that has not been sent yet, or asks the server to end the run. The person can keep typing, and once the box has words, Send shows beside Stop. A follow-up stays in the box until the first message starts sending.
- **Writing while the agent works.** Once a run is underway, a message the person sends joins it: the agent reads it after the step it is on, before its next move, so a correction changes its course at once. Until then the message waits at the bottom of the chat, below the reply in progress, faded, with a note that Dipper reads it after its current step and a Remove link that takes it back. Once the agent reads it, the message sits where it joined the reply, and the agent's work goes on below it. Stop also takes back the messages the agent hasn't read.
- If the AI model fails, Dipper retries and says the model is busy. If it still fails, the chat shows the problem. Try again resends the last message when that is what can be retried. Retrying a failed send does not post it twice. If submitting a choice or permission fails, the form asks the person to submit it again instead.
- A run also stops when the agent has asked questions and is waiting for answers, and after 25 turns, when the chat says it stopped after many steps and suggests asking again or narrowing the question.
- **No promises at the end of a turn.** The agent doesn't end a reply on work it says it will do next, such as "I'll check the dependencies, then remove the fields". It does the work in the same run. It ends a run only with the job done, a question or a write only the person can answer, or a [followed run](#a-followed-run) still going.
- **View activity.** Under each reply, a folded "View activity · 3 steps" lists what the agent did in plain words ("Queried the data", "Compared two periods", "Read a skill"), one line per command, and holds each function's result card. When the agent gathered [what people wrote](business-context.md#assembled-context), a "What Dipper read" card lists each term, event and note, and the brand context if the agent asked for it. A note shows its author and the date it was published, and an event who added it and when. An author the reader may not see is left off. The card opens to the exact text the agent was given. If the agent was given nothing people wrote, because nothing was found or nothing fit, there is no card. Otherwise the activity names commands only, never their inputs or results, and a command with no words of its own shows by its name, so nothing the agent did is hidden. A `plan` call is the one exception: the [plan](#plans) shows it.

### A followed run

A load, a dbt build, or a check the agent starts can take minutes or hours. The agent doesn't wait on it, and the person doesn't have to ask how it went: Dipper follows it ([data stack](data-stack.md#runs)) and tells the conversation when it ends.

- **The agent ends its turn.** Once the run is started, the agent says what it started, what it does when the run ends, and stops. The plan's step shows the run as it goes ([plans](#plans)). It never reads the run again and again, and never says it can't tell when the run ends.
- **The chat shows the wait.** While the agent isn't working and a run it started is still going, the conversation ends on a still line: the bird blinking beside an hourglass, each run by name with how it stands, such as "Waiting its turn, starts in about 3 min", "Running for 4 min, usually about 12 min", or "12 of 90 days loaded", then "Dipper picks up when it ends" and a link to Data health. The chat reads each run again every few seconds. Where a run can't be read, the line names it without how it stands. The line shows even when a plan's step shows the same run, since the plan may be out of view. Once the agent works again, the working line takes its place, and once every run has ended, it goes.
- **The run ends, and the agent carries on.** Dipper adds one line to the conversation, such as "Check of fct_shopify_orders failed", marked as Dipper's, not the person's. The agent reads what the run reported and takes the next step, such as fixing a failed check and starting it again, as though the person had said to go on. Its rules, its questions, and the writes it asks to make are the same as in any run. When the agent is already working, the news joins its run the way the person's message does ([above](#a-run-in-progress)). The reply waits to be read, with the unread dot, as any reply does.
- **Five in a row, then the person.** After five runs end in a row with no message from the person, the next one only adds its line, without the AI model, and says the person can write "go on" to continue. A message from the person starts the count again. Each time the agent carries on, its run keeps the 25-turn limit. An owner over the monthly cap ([AI models and usage](models-and-usage.md)) gets the line alone too.
- **What ends following.** A run that ends, however it ends, including a cancel. Removing the conversation from history stops following its runs, and the runs themselves go on. When the owner leaves `access.yaml`, following pauses and the runs are kept, as with [alerts](alerts.md): nobody is told, and following picks up again if the person is listed again.
- **Only in Dipper's chat.** Dipper tells no one outside the conversation, by email or in the browser. The CLI waits with `--wait`, and Claude and ChatGPT with `run.wait` ([commands](commands.md)).
