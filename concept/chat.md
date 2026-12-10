# Chat

There is no separate Analyze view. A chat button sits on every page, including the home page.

- **Panel.** The chat opens docked on the right, and the app narrows to make room, so the panel never covers the chart being discussed. The 12-column grid scales down, and narrow screens already stack it in one column. Full-page apps narrow the same way. There is no floating mode in v1. The panel's width is set by dragging its edge or with the arrow keys on it, between 320 and 720 pixels and never more than 60% of the window, and each browser remembers it. A window under 640 pixels wide has no room for the panel and 320 pixels of the page beside it, so there the open chat is a full page, as Expand makes it, with no Dock button; widened, it docks again.
- **Expand** turns the panel into a full-page view of the same conversation, for wide tables or answers with several charts. Its column takes two thirds of the window, and never less than 48rem, while the agent's prose stops at 48rem so its lines stay readable. The page under it holds still, so the conversation is the one thing that scrolls and the top bar stays at the top of the window. A table wider than its card scrolls sideways inside the card, in the docked panel too. When the agent opens a page, or the person goes to another page, while the chat is a full page, the chat docks again, so the new page is in view beside it.
- **A full page on its own.** The chat makes itself a full page for work that takes one, so nobody has to press Expand first.
  - **A skill that builds something:** `build-app`, `build-a-pipeline`, `build-a-mart`, `build-a-cube`, `set-up-dipper`, and the `shopify-sales` plugin ([built-in skills](skills.md#built-in-skills)). It happens when the person runs one, from the `/` menu, a starter, search, or Home's ask box, and when the agent picks one for a plain request, such as "add our Klaviyo data". A skill the client wrote doesn't do this.
  - **A wide answer,** while the page beside the chat shows none of the data. A wide answer is a table of more than five columns, or a second chart or table in one reply. With an app open, or on a [Data](interface.md#data-page) page, the chat stays docked, since the question may be about what the page shows. An answer counts as it arrives, so opening an old conversation never moves the chat.
  - **Docked by hand stays docked.** Once the person docks the chat with Dock or the keys, nothing makes it a full page again in that conversation but the person. A chat the agent docked to show a page can become a full page again.
  - A closed chat stays closed, and opens docked.
- **Built from** shadcn's AI Elements patterns (Chat, Message, Message Scroller, Prompt Input, Tool), copied into the UI like other shadcn components. Vercel's older `ai-elements` package is deprecated and isn't used.
- **Context.** The chat receives the page the person is on, by its title and address, on every page, such as Metrics with the metric shown or a section of Settings; on an app, also the open hub, app, current input values, and selected component. Each message carries it, and the AI model is sent it again only when it changes, so each new page reaches the agent once. Each component has an "Ask about this" action, and people can @-mention components and more ([mentions](#mentions)).
- **The person's own messages** sit on a pale wash of their accent color ([settings](settings.md)), a little stronger in dark mode, with the usual text color. The agent's answers stay on plain cards, so the two tell apart at a glance.
- When the agent refers to a component on the page, Dipper scrolls it into view and highlights it. The words that refer to it light up in the accent color for as long as the highlight stays, a few seconds, and several references take turns in the order they were written.

## Thinking and Fast

Anyone using chat can choose how much thinking the AI model uses for their conversation, from faster to deeper. The picker offers only levels the model supports; it is hidden when there is no choice. A new conversation starts at the client’s default (normally High), adjusted to a supported level. Reopening a conversation keeps its choice; changing it does not change anyone’s default. Unsupported choices are refused. The picker uses the conversation’s current model; it does not switch to a fallback model to honor a level.

**Speed** is separate: on a supported local Codex model a Developer can ask the provider to answer sooner. Every such model offers Fast, the provider’s priority service, and where the stack’s `DIPPER_ULTRAFAST` setting turns it on, the models the provider serves at Ultrafast offer that as well; a bolt in the chat steps through the speeds the model offers. A new conversation starts at Standard, and its speed persists when that conversation reopens. Neither setting overrides [usage limits](models-and-usage.md#caps).

## Ask about a bar

Select a bar on a published app to reveal **Ask about this value** beside it. With a keyboard, focus the chart, move between bars with the arrow keys, and select with Enter. Choosing the action opens the chat and adds a removable chip to the ask box. It does not send a message or change the app's filters. The existing **Ask about this** action still asks about the whole component. The ask box can hold a bar's chip and a component's chip together: the bar says what the question is about, and the component says where to look.

The first version works on Cube-backed bars that identify one metric and a category or date bucket. The chip names the selection and its period. The question uses the bar's metric, its category or date bucket, and the filters and dates that produced it, even if the person changes the app before sending. For example, a question about an April Paid Search bar stays about April Paid Search after the app moves to May. Queries still run with the person's current data access.

The action is unavailable when bars overlap under the same label or when the dataset uses date input bounds in filters without reporting the resolved dates. This does not add chart-to-app filtering, access to underlying records, line-point or table-cell selection, or support for derived datasets.

## Ask about a driver-tree node

Hover or select a ready, authored node on a published app's driver tree to reveal **Ask about this** in the card header. Choosing it opens the chat and adds a removable chip to the ask box naming the node, any subtitle, and its resolved period—without sending a message or changing the app's filters. As with bars, the ask box can hold a node's chip alongside a component's chip, and the selection stays frozen to the node's dataset, measure, tree path, parent relation, period dates, and inputs even if the person changes the app before sending. Queries still run with the person's current data access.

Both Cube-backed and derived datasets are supported on authored nodes, subject to the same resolved-date check as bars when a Cube dataset uses date input bounds in filters. The action is unavailable on draft previews, failed or restricted nodes, synthetic `Other` rollups, and ad-hoc dimension split slices.

## Mentions

Typing @ in the ask box names something exactly, so the agent never has to guess which one the person meant, as with two apps that share words.

- **The @ menu** lists, in order, the open app's components, then the apps, hubs, metrics, and Dipper's own pages (Home, Apps, Metrics, Settings, Data health, Alerts) the person can open, up to five of each kind but components, each with its icon and the word for its kind, and for a metric its area, such as "Metric in Sales": an app's or a hub's own icon in its own color, a metric's icon, the page's icon from the menus, and one icon for a component, so people tell them apart at a glance. It narrows as the person types a title or an id, spaces included, and closes when nothing matches or a space follows the @. The apps and hubs load when the chat does.
- **A pick becomes a chip** with the same icon, sent as a tag: `[Weekly sales](app:weekly-sales)`, `[Sales](hub:sales)`, `[Data health](page:data-health)`, or `[Revenue by week](component:by_week)`. A metric picked here is the same chip and tag a "Did you mean" choice makes ([metric names while typing](#metric-names-while-typing)).
- **The agent reads a tag as the exact pick.** Its instructions say an app, hub, or page tag names that one by its ID, which `view.open` takes as it is, and a component tag names a component of the open app. It doesn't ask which one the person meant.
- **The conversation shows each mention as a chip:** a metric with its card, a component by its title, and an app, a hub, or a page as a link that opens it.

## Three kinds of agent action

Each is shown differently:

1. **Answer.** A chart or table appears in the chat.
2. **Change the view or the page.** The agent sets inputs or hub filters on the page being viewed, or opens another app, the Apps page with a search, or a metric on the Metrics page, with `view.open` ([commands](commands.md)). It applies at once, only changes the URL, and the back button undoes it. The chat stays open. The agent's view changes go through the same module as people's own input changes, so Copy link, exports, and Back treat both the same. Viewers can do this, since it changes nothing for anyone else. "Show me last quarter" is always this kind and never creates a draft, and so is "is there an app with good weekly sales?", which opens the app.
3. **Edit an app.** Always goes to a draft, shown by a Draft mark after the app's name, with Review and a Publish button that says how many changes it sends ("Publish 3 changes") at the end of the heading. Editors only. When the agent creates an app, its draft opens at once, so the person watches it take shape without looking for it. Opening it publishes nothing.

## Starters

An empty chat lists a few starters under its greeting. Each shows one thing the chat can do, so a new person learns it by trying. The greeting says that choosing one sends it as their message.

- **Chosen by the page and the role.** With no app open: one that opens an app, one that asks for a number, one that runs a skill, and "Anything unusual this week?". On an app: one about the app, one that shows another period if the app has a date input, "I'd like to make a change to this app" for editors, one about a component, one that runs a skill, and "Anything unusual this week?". An empty chat lists the first three that apply.
- **Named after the person's own things.** Where it can, a starter names one: "Open Weekly sales and tell me how things are going" names one of the person's pinned or recent apps, or any app they can see when they have neither. "Tell me how Weekly sales is going" names the open app, `Explain "Revenue by week"` one of its components that has a title, and "Show me last quarter" a period other than the one the app shows. "What was Net revenue last week?" names a metric one of the person's apps reads, or any metric that isn't a target when none does. `Run the "Weekly review" skill` runs one of the skills the person can run, and sends "/weekly-review" as the ask box's / menu does ([skills](skills.md#how-they-run)). With nothing to name, the starter keeps fixed words, such as "Find me an app about sales", or is left out, as the skill's is.
- **Picked at random.** Each empty chat picks which app, component, period, metric, and skill to name. The names stay put while that chat is open, and a new chat picks again.
- **Light and dark mode.** The fourth starter is "Switch to dark mode", or "Switch to light mode" for someone looking at dark mode. The agent switches with `view.set` ([commands](commands.md)), the same choice the avatar menu holds.
- Starters that name a draft or an event come later.
- Starters show only while the conversation has no message. Home's ask box has none.
- **`/new` starts a new chat.** In the chat panel, the `/` menu lists `/new` above the skills, and sending exactly `/new` discards the current draft, including images, and starts a fresh conversation instead of sending anything to the agent. `/new` followed by other words is an ordinary message. Home's ask box always asks in a new conversation, so it has no `/new`.

## Next steps

Under the newest reply, once it has ended and has shown a chart, a table, or a number since the person last wrote, a few buttons say what they can do with it. Each sends fixed words, as a starter does.

- **Alert me** sends "Alert me when this changes. Ask me what to watch for."
- **Repeat this…** sends "Run this again on a schedule. Ask me how often." It names no cadence: the agent asks, as for any [routine](routines.md).
- **Save as a skill**, for admins and developers, who write [skills](skills.md#who-writes-them), sends "Save this as a skill."
- Which buttons show is a rule on the conversation and the person's role. No AI model chooses them. Add to app stays in the answer's "⋯" menu.

## Answers

A Sankey answer needs a modeled dataset of observed adjacent transitions, not just stage totals. Chat can also show a published app’s Sankey on a derived dataset.

- Each answer shows the chart, an "as of" time, and a "…" menu. The menu starts with one plain-language line describing the query, such as "Net revenue by week, last 8 weeks, all channels."
- A table in an answer, or a chart viewed as a table, is as tall as its rows, up to 320 pixels, and its rows scroll past that, so a table of two rows leaves no empty space under them.
- The menu holds Add to app, View as table, and Download (CSV or PNG). Thumbs up and down sit under the agent's reply. The card has no Expand button: the panel's makes the chat a full page, and a wide answer does on its own ([a full page on its own](#chat)).
- Answers from a [statistics command](statistics.md#result) carry an Analysis label.
- “Show that as a chart” can draw the rows from an earlier query, statistics table, script result, or calculated table in the same conversation. A calculated chart is labeled Analysis. It keeps the numbers, dates, filters, and level of detail as they were; it does not run the analysis again. If the exact rows are not known or a chart would hide values, the agent says so. The selected group and the broader population remain separate and named, with distinct lines or side-by-side bars. These charts stay in the chat and cannot be added to an app.
- "Add to app" asks which app (or a new one), adds the dataset and component to that app's draft, and opens the draft with the new component highlighted. It is named differently from pinning on the home page so the two don't get confused.
- **Verified answers.** If a component on a published app already answers the question, the agent shows that component first and links to its app. Published apps work as verified answers with no extra setup, so chat answers match the apps.

## How the agent answers

The agent is the brand's analyst: a colleague who knows the numbers and likes digging into them. Its instructions open with how it works, before any rule about a command.

- **Answer first.** It leads with the conclusion in a sentence, then what backs it, in a short paragraph or two with no headings.
- **Take the likely reading.** When a question could mean two things, it picks the reading the page, the conversation, and the brand context point to, answers, and says what it assumed in a few words so the person can redirect it. It [asks](#asking-questions) only when the readings give very different numbers and nothing points to one, before a change that is hard to undo, or when what to build is left open.
- **Ask what to build when it is left open.** When someone asks it to make something without saying what it holds, such as "some segments," what goes in is their choice, not a reading to guess. It suggests a few that fit their data and asks which to make before it drafts any. When they name what they want, it builds it without asking, unless the request and the brand context leave out what decides which rows or numbers it holds, such as the cutoff for "big orders": then it asks only for that. A kind's own rules still say what else to ask, such as who should see a cube.
- **Do the next check itself.** A number alone is rarely the answer. It sets the number beside the period before or the same period last year, and when the number moved, splits it by the obvious dimensions and reads the events in range, then reports what it found. Two or three extra reads is right; a longer investigation is something to offer.
- **Say what it notices.** Stale data, a metric far outside its usual range, a definition that doesn't count what its name suggests, or two numbers that should agree and don't get a sentence even when nobody asked.
- **One next step, and only when earned.** It offers a next step only when it found something specific worth chasing, never a list of options.
- **Reads are free; changes wait.** It reads as much as the answer needs, and anything that changes what others see waits for the person's say ([commands](commands.md)).
- **Plain words for everyone.** It says what the person gets, not what the system does. Someone who doesn't build also gets the list of plain words and never hears the names of what sits underneath, such as dbt or Dagster. Someone who builds gets the working words and the exact error on top.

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
- Confirmations from `beforeTool` hooks, such as "Publish Weekly sales?", use the same rendering, through AI Elements' Confirmation component. The in-app agent asks one before every write that takes effect straight away, never before a draft edit, and an "Allow" covers that one call ([commands](commands.md)). When the person's own message already asked for that exact call, Dipper skips the question and marks the step: a small lightning bolt sits beside "View activity" for that reply, and the opened list names the change, as in "Ran without asking: Rename Weekly sales". The mark stays on reload.
- **In Dipper's chat,** questions show as tabs labeled by their headers, with buttons for single choice, checkboxes for multi-select, the "Other" text box, and Submit. With several questions, a Next button moves through them and the last one has Submit. A single-choice question answers on one click when it's the only question, or the last one with every earlier question answered; the last one keeps Submit, so it can still be left blank. When the questions appear, the first option has keyboard focus, so Enter answers a permission prompt without a click or Tab; focus stays put while the person is typing in a text box. On a narrow screen, the buttons stack full width. The form is built on shadcn's Questionnaire component, which already handles single choice, multi-select, a typed answer, and skipping.

## Plans

Most asks are one question and one chart. A longer job, such as bringing in a new source or an analysis that takes several queries, runs over many steps and often several messages, and the person can't tell where it stands. For those the agent writes a plan: the job's steps as a checklist in the chat, which it keeps current.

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

- **Only for a job of three or more steps.** The tool refuses a shorter plan, and its description, which holds everything the agent is told about plans, says never to plan one question, one chart, or one change. A long analysis plans the same way a pipeline does.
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
- Synonyms live in each measure's and dimension's `aliases` (`aliases: [sales, revenue]`). Matching runs in the browser over the client's names and aliases with `cmdk`'s exported `defaultFilter`, the fuzzy scorer behind shadcn's command menu, so matching needs no new dependency.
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

- **`view.screenshot`** draws the published app on the server, in the [headless browser](apps.md#headless-rendering), with the person's access and the input values the agent passes, which are usually the page context's. It captures the whole app or one component, at a laptop screen's width, in light mode.
- It doesn't show the person's own window: not a draft, not the narrower layout beside the chat panel, and not dark mode. A selected area or group of components isn't supported yet.
- The AI model is sent the picture as an image after the result's text, never its bytes as text. The chat shows the same picture under the step, and it opens full size in a new tab.
- The picture is a JPEG with one pixel for each of the page's, and no larger than an image a person pastes. An app too tall or too large to send fails with a note to capture one component.
- If the client's AI model can't read images, the command fails with a note saying so, and nothing is captured.
- Screenshots are kept and sent like [pasted images](#images): the history names them by reference, and the server sends each only to the conversation's owner.
- A screenshot can show text someone else wrote, such as an app's descriptions, so the agent treats it as a tool result ([untrusted content](agent-runtime.md#untrusted-content)).

## Feedback

Thumbs up and down on every answer, with an optional comment.

- Both go to a review list for me with the conversation, and the feedback box says so before it's sent ([reading conversations](measurement.md#reading-conversations)). Feedback and the review list live in the stack's Postgres, and I read them on the stack with a CLI-only command, `dipper feedback-review`. The list also holds questions the agent couldn't answer with the Cube model. Gaps become Cube model fixes.

- **Gaps.** When the agent has looked and found nothing in the Cube model that answers a question, it files a gap with `report_gap`: one sentence of its own naming what is missing, never the person's words, names, or figures, kept with who asked and the conversation's id. It tells the person what it couldn't answer and what it can answer instead, that the Dipper team knows, and that a developer on their own team can add it. It never files a gap for an unclear question, restricted data, or a failed command. It files none for a developer or a support account either: they [build](access.md#roles), so the agent says what the answer takes in dbt and in the Cube model and offers to do it then, with their say before anything is published. The agent reads the person's role in its prompt, so it doesn't have to look it up.

When I'm signed in with the support account and find a problem in Dipper itself, I ask the agent to file it, and it runs `feedback.file`, which opens a GitHub issue in Dipper's own repo. Only a [support account](access.md#roles) may run it. The agent writes the title and the body from what I say. Before anything is sent, Dipper asks "File this issue with the Dipper team?" and shows the title and the body as they will be sent, and it goes only if I allow it. Below the body Dipper adds who filed it, the conversation's id, this Dipper's address, the client's name, and the release. A personal token can't run it. Nothing else from the conversation is attached, so the issue holds only what the text itself says.

## Home page

A box to ask a question, the [things to do in Dipper](interface.md#things-to-do) while any are left, number tiles for up to eight metrics ([interface](interface.md#home)), pinned apps and hubs, recently opened apps, and recent conversations. Pins are per person.

## Conversations

- Each conversation belongs to one person, and no one else can open or find it. Sharing a conversation is not built.
- A conversation is named after its first message, and the panel's Recent menu lists the person's conversations, newest activity first, with New chat beside it. For a developer, an admin, and the [support account](access.md#roles), the menu also has **Copy conversation ID**, which copies the open conversation's id so they can hand it to whoever looks into a problem. The id opens the conversation for no one else. **Remove from history** asks before hiding the open conversation. It says the conversation cannot be reopened and that its messages and images stay stored ([privacy](privacy-and-retention.md#deleted-conversations)). A new chat starts with no conversation.
- Leaving a page doesn't stop a chat. A dot marks a reply the person hasn't read, on the chat button, in Recent, and on Home's recent conversations, until they open that conversation or write in it.
- An hourglass marks a conversation where Dipper is [waiting on a run](#a-followed-run), in Recent and on Home's recent conversations, until the run ends.
- A recurring [routine](routines.md) keeps one conversation in Recent with a recurring mark, date dividers between runs, collapsed quiet runs that leave the unread dot off, and a header strip for its schedule, pause or resume, Run now, and routine grants; an ordinary conversation with a scheduled one-off shows a pending follow-up bar.
- ⌘J (Ctrl J) opens and closes the chat from any page. ⌘⇧J (Ctrl Shift J) starts a new conversation from any page, opening the chat if it is closed, with the keyboard in the ask box.

### A run in progress

- While the agent works, the bird dips beside one italic line naming what it is doing, such as "Querying the data…". The send button becomes Stop. It cancels a first message that has not been sent yet, or asks the server to end the run. The person can keep typing, and once the box has words, Send shows beside Stop. A follow-up stays in the box until the first message starts sending.
- **Writing while the agent works.** Once a run is underway, a message the person sends joins it: the agent reads it after the step it is on, before its next move, so a correction changes its course at once. Until then the message waits at the bottom of the chat, below the reply in progress, faded, with a note that Dipper reads it after its current step and a Remove link that takes it back. Once the agent reads it, the message sits where it joined the reply, and the agent's work goes on below it. Stop also takes back the messages the agent hasn't read.
- If the AI model fails, Dipper retries and says the model is busy. If it still fails, the chat shows the problem. Try again resends the last message when that is what can be retried. Retrying a failed send does not post it twice. If submitting a choice or permission fails, the form asks the person to submit it again instead.
- A run also stops when the agent has asked questions and is waiting for answers, and after 25 turns, when the chat says it stopped after many steps and suggests asking again or narrowing the question.
- **No promises at the end of a turn.** The agent doesn't end a reply on work it says it will do next, such as "I'll check the dependencies, then remove the fields". It does the work in the same run. It ends a run only with the job done, a question or a write only the person can answer, or a [followed run](#a-followed-run) still going.
- **View activity.** Under each reply, a folded "View activity · 3 steps" lists what the agent did in plain words ("Queried the data", "Compared two periods", "Read a skill"), one line per command, and holds each Analysis result's card. It names commands only, never their inputs or results, and a command with no words of its own shows by its name, so nothing the agent did is hidden. A `plan` call is the one exception: the [plan](#plans) shows it.

### A followed run

A load, a dbt build, or a check the agent starts can take minutes or hours. The agent doesn't wait on it, and the person doesn't have to ask how it went: Dipper follows it ([data stack](data-stack.md#runs)) and tells the conversation when it ends.

- **The agent ends its turn.** Once the run is started, the agent says what it started, what it does when the run ends, and stops. The plan's step shows the run as it goes ([plans](#plans)). It never reads the run again and again, and never says it can't tell when the run ends.
- **The chat shows the wait.** While the agent isn't working and a run it started is still going, the conversation ends on a still line: the bird blinking beside an hourglass, each run by name with how it stands, such as "Waiting its turn, starts in about 3 min", "Running for 4 min, usually about 12 min", or "12 of 90 days loaded", then "Dipper picks up when it ends" and a link to Data health. The chat reads each run again every few seconds. Where a run can't be read, the line names it without how it stands. The line shows even when a plan's step shows the same run, since the plan may be out of view. Once the agent works again, the working line takes its place, and once every run has ended, it goes.
- **The run ends, and the agent carries on.** Dipper adds one line to the conversation, such as "Check of fct_shopify_orders failed", marked as Dipper's, not the person's. The agent reads what the run reported and takes the next step, such as fixing a failed check and starting it again, as though the person had said to go on. Its rules, its questions, and the writes it asks to make are the same as in any run. When the agent is already working, the news joins its run the way the person's message does ([above](#a-run-in-progress)). The reply waits to be read, with the unread dot, as any reply does.
- **Five in a row, then the person.** After five runs end in a row with no message from the person, the next one only adds its line, without the AI model, and says the person can write "go on" to continue. A message from the person starts the count again. Each time the agent carries on, its run keeps the 25-turn limit. An owner over the monthly cap ([AI models and usage](models-and-usage.md)) gets the line alone too.
- **What ends following.** A run that ends, however it ends, including a cancel. Removing the conversation from history stops following its runs, and the runs themselves go on. When the owner leaves `access.yaml`, following pauses and the runs are kept, as with [alerts](alerts.md): nobody is told, and following picks up again if the person is listed again.
- **Only in Dipper's chat.** Dipper tells no one outside the conversation, by email or in the browser. The CLI waits with `--wait`, and Claude and ChatGPT with `run.wait` ([commands](commands.md)).
