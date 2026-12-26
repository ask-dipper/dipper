---
title: Dig deeper with an analysis
for: everyone
commands: [app.create, app.edit, analysis.run, app.publish, app.set, metric.draft, function.draft]
---

# Dig deeper with an analysis

Some questions need more than your metrics can answer: “Do late deliveries cost us
repeat orders?” An **analysis** holds that work on one page, as text and steps you
can run again. Each step runs a query or some Python, and can build on the steps
above it.

Numbers from warehouse tables and Python carry a **Custom calculation** label, because
nobody has defined them for the whole company. For numbers people check every
week, [build a dashboard](build-an-app.md).

**Who can do this:** Developers, and editors with the
[warehouse scope](access.md#let-an-analyst-query-the-warehouse), can make, edit and
run analyses. Anyone can read one that’s shared with them.

## Start from a chat answer

When an answer shows a chart, a table or a number, choose **Keep as an analysis**
under it. Dipper rebuilds the answer as text and steps, runs them and checks the
result against what it told you. The new analysis opens as a draft beside the chat.

## Start from a blank page

1. Choose **Apps → New app → Analysis**. Name it after your question, then choose
   **Create analysis**.
2. Choose **Add a step** and pick a kind:

   - **SQL on warehouse tables** reads any table Dipper can.
   - **SQL on the steps above** works on rows you already have.
   - **Python** gets earlier steps as tables. Pick them beside **Reads**.
   - **Text** is for your question, your method and what you found.

3. Change the code in the step, then press Cmd or Ctrl+Enter to run it.
4. Pick **Table**, **Bars**, **Line** or **Number** to change how its rows look.

You can also ask in chat: “Add a step that counts returns by reason.” Ask there for a
step on your metrics too, whose numbers are governed.

## Run it again

Opening an analysis runs nothing. It shows the rows from the last run and when that
was. **Run all** runs every step in order. The play icon on a step runs that step,
and any it reads that changed.

A step marked **Changed since** was edited after it ran, or a step it reads has
changed. New data in the warehouse doesn’t mark a step, so run it again when you
need fresh numbers.

## Share what you found

1. Run every step. An analysis with a step that hasn’t run as it is can’t be published.
2. While editing, look at **Others see** under each step’s rows and choose the
   columns to share. Every other column shows `[hidden]`. Leave out names, emails and
   anything else about one customer.
3. Choose **Publish**, then [choose who can open it](share-an-app.md).

Readers see the rows from the last run, never the code. **Run all** on a published
analysis updates the rows for everyone.

## Turn a step into something everyone can use

Point at a step and choose **Make a metric** on SQL, or **Save as a function** on
Python. Dipper drafts it and compares its numbers with the step’s. A developer
publishes a metric. A developer or an admin publishes a function.

## Troubleshooting

- **There’s no Analysis under New app.** You need the developer role, or the editor
  role with the warehouse scope. Ask an admin.
- **Dipper says a step is missing rows.** A step on a warehouse table returns up to
  10,000 rows, and later steps won’t work from part of the data. Group or filter in
  that step’s SQL.
- **A column shows `[hidden]`.** Its author hasn’t shared it. Ask them to.
