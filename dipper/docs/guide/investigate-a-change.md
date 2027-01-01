---
title: Investigate a change in sales
for: everyone
commands: [function.list, function.run, function.draft, query.run, answer.chart, function.write]
---

# Investigate a change in sales

Orders jumped on Friday. Was that a real change or an ordinary busy day? Dipper
can run the statistics for you: whether a day sits outside its usual range,
whether a trend is real, and which channels or products moved the total.

These results carry a **Custom calculation** label. A metric is a number your team has
defined and checks. These are calculations Dipper ran for this one question.
The label tells you which you’re reading. On a chart or a table it shows when you
hover over the card, and it opens to one sentence on how the numbers were worked out.

**Who can do this:** Anyone who can read the numbers can ask Dipper to investigate them, in
workspaces where the code sandbox is set up.

## Investigate a change

1. Start with a fair comparison: two periods of the same length, both complete.

   > Compare orders last week with the week before. Which sales channels changed
   > the most?

2. Narrow it down based on what you see:

   - **One unusual day:** “Was Friday outside the usual range for a Friday?”
     Comparing a Friday with other Fridays avoids being fooled by your normal
     weekly pattern.
   - **A longer shift:** “Are weekly orders trending down over the last six months?”
   - **Two numbers together:** “Did ad spend and orders move together over the
     last 12 weeks?”
   - **What’s behind the total:** “Which products explain the drop in net revenue
     last month?”
   - **Trying out values:** “What would weekly orders be at $20k of ad spend and
     15% off?” This reads your past weeks. It isn’t a forecast.
   - **Bought together:** “Which products end up in the same order more often than
     chance?”
   - **Grouping similar items:** “Group our customers by order count and total
     spend over the last year.”

3. Check what else was happening at the same time. Ask “Which dates and filters
   did you use?”, then compare them with what your team did on those days, such
   as a flash sale or a site outage. A sale on the same day is a strong clue, though it
   isn’t proof on its own.

## Check that two sets of data agree

Ask Dipper to compare them, and say what names a row in each:

> Compare stock in our store with the warehouse’s count, by SKU. Which are missing, and
> which numbers are different?

Dipper pairs the rows and lists what only one side has and each value that differs. It works
for a supplier’s price list against yours, or for checking a move from one tool to another.

- **Small gaps:** say how far apart two numbers may be, such as “ignore differences under
  a cent.”
- **Repeated SKUs:** a row Dipper can’t pair with exactly one other is listed for you to
  check, never guessed.
- **Names spelled several ways:** a developer can keep the corrections in
  [a lookup table](seeds.md), so the two sides match next time.

## Save a calculation you’ll want again

Ask Dipper to keep it: “Save that as a function we can all run.” Dipper writes it as a
**function**, tries it on your data and saves a draft.

- Any editor can draft functions and run their own drafts.
- A developer or an admin publishes one for everyone. Until then, only they and its
  author see it.
- Functions can use each other, so a saved one can be a step in the next: “Group our
  customers, then check which group’s orders are falling.”

Ask “Which functions can I run?” to see yours beside the ten that come with Dipper.

## Run a function that takes a while

A saved function can take up to 10 minutes. When one isn’t done in about 20 seconds, Dipper says
it’s still running, and you can carry on with something else in the same chat. The result appears
there when it’s ready, and Dipper picks up where it left off.

To end one early, ask Dipper to stop it. **Stop** in the chat ends what Dipper is doing at that
moment, not a function that already runs by itself.

## Keep the result as a table

A developer can save what a function works out as a table, such as a churn score for each
customer, so metrics, dashboards and other functions can use it.

1. Ask Dipper: “Save the churn scores as a table.” It shows a few rows, then asks before it
   saves them. Each save replaces the whole table, up to 200,000 rows.
2. The first time, say which columns hold personal details. Dipper then drafts the model and
   metrics over the table for you to review.
3. To keep the scores current, ask for a [routine](routines.md) that saves them again.

If Dipper says it can’t save tables here, whoever hosts your Dipper has to turn that on.

## Read from another tool

A saved function can read straight from another tool’s API, such as today’s spend from your
ad platform, when no load brings that data in yet.

1. A developer or an admin asks Dipper in chat: “Set up a read-only key for our ads platform.”
   Dipper looks up how the tool’s API works, says where to make the key, and shows a form with the
   rest filled in. Check the address, then enter the key in the form, never in a message. Dipper
   tries it with one read and says whether it works. You can also add one under **Keys to your
   tools** in **Settings**: choose **Add key**, then **Reading**. Admins find it on the **AI and
   API keys** page, and developers as a page of its own.
2. Ask Dipper for the function: “Save a function that gets this week’s spend for each
   campaign from the ads API.” Dipper adds the key as each request goes out. The function and
   the chat never see it.
3. A developer or an admin publishes the function, and then anyone who can run it can ask for it.

A key added here only reads. Dipper refuses any request meant to change something in the tool.

## Change something in another tool

A saved function can also make changes, such as pausing ads that lose money. It needs a
key of its own, added under **Keys to your tools** in **Settings** with **Add key**, then
[**Making changes**](workspace-settings.md#add-keys-to-your-other-tools).

1. Ask Dipper to run the function. It lists the changes it would make and makes none. When
   a later step needs the tool’s reply, such as a new order’s number, the list stops there
   and says so. If that takes a while, Dipper asks you once the list is ready.
2. Check the list and answer the question. **Allow once** covers this run. **Allow until its
   code changes** also lets it run for you later without asking, in chat or on a schedule,
   with any inputs and up to the limit shown. You won’t see those changes before they’re
   sent.
3. To repeat it, ask for a [routine](routines.md) that runs the function.

Ask “Which functions can make changes without asking me?” to see what you allowed, or to
take one back.

If a run stops partway, the changes it already made stay, and Dipper lists them. If the tool
never answers, the change may have happened. Dipper doesn’t send it again, so look in the
tool before you run the function again.

## Turning a finding into a dashboard chart

If you say “Show that as a chart,” Dipper charts the rows it already calculated
without rerunning the statistics or fetching newer data. That chart stays in
your conversation, and it doesn’t create a new metric.

To keep watching the finding, put one of these on a dashboard:

- **A chart of a defined metric.** Ask for one, then [add it to an app](build-an-app.md).
- **The calculation itself.** If you can edit the dashboard, ask “Save that as a
  function and add it to the Sales dashboard.” It runs again on the dashboard’s own data and
  follows its filters. The card keeps its **Custom calculation** label. A developer or an
  admin publishes the function before the dashboard can be published.

## Troubleshooting

- **A day is missing.** Don’t read it as zero. [Check how fresh the data is](freshness.md),
  then ask again for a range of complete days.
- **Too little history.** A trend needs enough points to mean anything. Ask
  for the daily figures and read them yourself, or widen the period.
- **Two numbers moved together.** That alone doesn’t tell you one caused the
  other. Both may follow something else, such as the season.
