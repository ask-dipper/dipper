# Alerts

An alert is the everyday word for a [routine](routines.md) with a check on data and nothing else to do. It sends its owner a message when the check turns true, such as net revenue passing 50,000 this week or ROAS falling under 2. This page is about the check, which any routine can have. Who owns a routine, where it is kept, its states and its page are in [routines](routines.md).

## The alert

- A routine's `check` holds what it reads (a query, or a copied dataset), its SQL, a channel, an optional one-line note from the owner ("Check the Meta campaigns"), its options, and the app it came from, if any. The name and the schedule are the routine's.
- **Alone,** the check sends a message when it turns true. The routine uses no AI model and has no chat, and counts toward the 25 active [routines without AI](routines.md#a-routine-without-ai) each person may have.
- **With work to do,** the check decides when the routine's prompt, skill or task runs, each time the check would otherwise have sent. "When refunds pass 8%, find out why" is one routine. The work reports its own result, so the check sends nothing itself.
- An alert is **active**, **paused**, or **completed**. A completed alert has sent its one message ([sending](#sending)) and runs nothing until its owner turns it back on.

## The check

Every alert uses one mechanism: a dataset, then one `SELECT` over its rows. The dataset is a Cube query, as `query`, or a copy of an app's dataset that SQL or a [saved function](functions.md) works out, as `data`. A check has one of the two.

- The query has the format `query.run` takes ([datasets](datasets.md#queries)), so definitions stay in Cube and the owner's access applies.
- **Dates that move.** The query can also carry `dates`: a time dimension and one of Dipper's own [date filters](datasets.md#dates), such as the last 7 completed days. Dipper works the dates out again at each run, in the client's time zone and weeks, as an app does. A fixed `dateRange` stays fixed.

  ```yaml
  query:
    measures: [sales.net_revenue]
    dates:
      dimension: sales.happened_at
      range: { operator: in_last, count: 7, unit: day, completed: true }
  ```

- The `SELECT` runs like a [derived dataset](datasets.md#derived-datasets), in its own locked-down DuckDB, over the dataset's rows as the table `result`. It reads up to 1,000,000 rows ([row limits](datasets.md#row-limits)) and stops after 30 seconds.
- It returns exactly one row with a boolean column `triggered`. Its other columns are the values the message quotes, such as the current value and the limit it was checked against. No rows, several rows, no `triggered` column, or a `triggered` that is null or not a boolean is a failed run.
- `routine.create` and `routine.update` run a new check once, as the person, and refuse one that fails.
- Anything the SQL can say is a check. "More than 2 standard deviations above the last 90 days":

  ```sql
  SELECT
    today.net_revenue AS value,
    past.mean + 2 * past.sd AS threshold,
    today.net_revenue > past.mean + 2 * past.sd AS triggered
  FROM (SELECT net_revenue FROM result ORDER BY day DESC LIMIT 1) AS today,
       (SELECT avg(net_revenue) AS mean, stddev(net_revenue) AS sd
        FROM (SELECT net_revenue FROM result ORDER BY day DESC OFFSET 1)) AS past
  ```

- **Presets write the SQL.** "Goes above", "falls below", and "reaches" a threshold need no SQL. A routine's `check`, and `routine.preview`, take one as `preset`, with the measure, comparison, and threshold, and write the `SELECT`. The alert form sends a preset. When chat is available, **Custom** closes the form and opens chat for a custom condition or schedule. It drafts a message naming the measure, dataset and app without replacing the person’s words, sending anything or creating an alert. Dipper asks for the details before creating the alert. A value that is missing, as for a period with no rows, is never past its threshold.

  ```sql
  SELECT sales_net_revenue AS value,
    50000 AS threshold,
    coalesce(sales_net_revenue > 50000, false) AS triggered
  FROM result
  ```

- A check reads the dates its query names. To leave out an unfinished period, since a half-finished day looks like a drop, the date filter says `completed: true`.
- **Data that something works out.** `data` holds the dataset's name, that dataset with every one it reads, and the inputs they name, each with the value to use as its default. It runs as an app runs it: Cube as the owner, then the [derived SQL](datasets.md#derived-datasets) or the [function](datasets.md#function-datasets). So a check can watch a forecast, or what `builtins.stats.anomaly` finds, which allows for trend and weekly patterns. It reads at most 10,000 rows of the last dataset, copies at most 20 datasets, and never holds a [notebook's own steps](notebooks.md#steps).
- A preset watches a column of `data` by its name, and needs one row. A run says which columns there are, so `routine.from_dataset` runs the dataset to list them, and says so where there are several rows and the condition has to be SQL.

### New data

A check can be true each time new data comes in, whatever its numbers, as `newData: true` in place of a preset or SQL. "Brief me once the morning's orders are in" is one routine, and nobody has to guess when a load ends.

- It goes by the [coverage](data-stack.md#freshness) of what its query or data reads, as a result's "as of" does. When several sources feed it, it is true once all of them go further.
- What was there when it was made isn't new, so the first load after that is the first to make it true. Each load makes it true once.
- It looks on the routine's schedule, each hour when none is given, and waits out the quiet period.
- It is refused where Dipper can't tell when the data last changed. One that can no longer tell is a [failed run](#failed-runs).
- Alone, it sends "New data" with how far the data goes. It can expire after sending. It can't repeat while true or tell when it clears, since it is over at once.

## From a component

- "Alert me" in a component’s actions menu starts an alert from what the component shows. It is on a published app, for a component that reads a dataset.
- For a Cube dataset, the alert copies its measures and filters with the page's current input values, without the dataset's grouping, so the check reads one number for the period. It keeps a link back to the app. A later change to the app doesn't change or break the alert.
- Relative dates stay relative: the page's date filter becomes the query's `dates`, without its comparison, so "last 7 completed days" moves with time.
- For a dataset that SQL or a function works out, the alert copies it with everything it reads, and each input the page set. A saved function is named, not copied, so a new version of it changes the alert, and `function.remove` refuses while an alert uses it. When it doesn't return one row with a number, "Alert me" offers chat to write the condition.
- `routine.from_dataset` works this out, so the agent, the CLI, and the external MCP can start an alert the same way.

## Schedule

- The schedule is a five-field cron expression, read in the client's time zone ([client config](hosting.md#repos)): minute, hour, day of the month, month, and day of the week, with lists, ranges, steps, and month and weekday names. The minute is one number, so no schedule runs more than once an hour. A routine with a check needs a schedule. One Dipper can't run is refused, with the field that is wrong.
- `routine.create` also takes hourly, daily, and weekly choices, such as `{ every: week, weekday: monday, hour: 9 }`, and writes the cron. The form offers the same choices. For other schedules, the agent writes the expression from plain words. Every routine the commands return has its schedule in words, such as "Weekdays at 9:00 AM", and its next run. A schedule the words don't cover is shown as written.
- **Quiet period.** The workspace sets hours when no check runs, as `alerts.quiet` in `dipper.config.yaml`. A routine without a check ignores them, so an early-morning briefing runs on time. A run that falls inside it waits and runs once when the quiet period ends, however many runs were held. The alert's next run says when it will really run.
- **No new data, no run.** A run is skipped when the [source coverage cutoff](data-stack.md#freshness) of its sources hasn't moved since the alert's last run that had an answer, so stale data never fires or clears an alert. A check on data with no coverage runs every time.
- **Run now.** `routine.run` checks at once, for the owner or a developer, whatever its schedule or quiet period and whether or not there is new data. It checks as the owner, keeps the run and who asked for it, and sends whenever the check is true, even if the owner was already told. A paused alert runs and stays paused. A developer sees whether the check was true and whether the message went out, never the row it read. It can deliver to Inbox on a stack without email.
- **A pass each minute.** The app server runs every active check whose schedule has a time since it last ran or was changed, one at a time. A time missed while the server was down runs once afterwards, looking back a week at most.
- **Clock changes.** A time that doesn't exist on the day clocks go forward is skipped that day, and a time that happens twice when they go back runs twice.
- The scheduler is one of the [passes the app server makes](hosting.md#work-that-starts-by-itself). It logs a line every ten minutes that it is running, so one that stops shows as that line going missing ([logs and measurement](measurement.md#uptime-and-missed-schedules)).

## Access

- A check runs as its owner, with their role, groups, and masking as they are at the time of the run.
- If the owner can no longer see a member the check reads, the alert pauses at once and tells them why.
- Everything else is as for [any routine](routines.md#access). An admin who can see an alert can't preview its check or read its runs.

## Sending

- An alert sends when its check turns from false to true. While the check stays true it sends nothing more, and a turn back to false arms it again.
- An alert already true when it is created sends on its first run. The form's Preview, and `routine.preview`, run the check on current data first, such as "This would send now: value 60,112, threshold 50,000." Nothing is saved or sent.
- A run records that a message went out only when one did. A message that couldn't be sent goes out on the next true run.
- Options, each off by default:
  - **Repeat while true:** send again every so many hours, such as every 72, for as long as the check stays true.
  - **Expire after sending:** the alert sends once and becomes completed. It stays active until its message has gone out.
  - **Tell me when it clears:** also send when the check turns back to false.
- The options are set through `routine.create` and `routine.update`. The form doesn't offer them.
- **Channels.** The owner chooses [Inbox](inbox.md), email or both in the alert form or on its page. A new check defaults to `both` where email is set up and to Inbox where it isn't, and `routine.update` can change its `channel`. An existing alert keeps its choice. Postmark sends plain text from the address sign-in emails use. Inbox works without Postmark and without an AI model.
- Each alert's Inbox notices share one private conversation. Dipper writes them directly. If the chat service is down, Inbox keeps the notices readable. When both channels are chosen they work independently. A delivery to at least one counts as sent so the next check won't repeat a delivered message because another channel failed.
- **The message** carries the alert's name, the owner's note, the columns of the check's row, the data's "as of", and links to the alert and its app. There are six: now true, new data, still true, back to normal, not running, and paused. The last two say why.
- **Personal data is never sent.** When anything the check reads, down through every dataset it copied, is a member flagged as PII, the message carries none of the check's values, whatever the owner's groups ([privacy](privacy-and-retention.md)). The SQL can rename a column, so Dipper can't tell which values came from that member.
- **A function's numbers are marked.** The message says "Custom calculation" and how they were worked out, as an app does, since they aren't [governed](datasets.md#function-datasets).

## Failed runs

- A run that fails is neither true nor false, so it never sends or clears an alert.
- The owner hears after 3 failed runs in a row for an alert that runs more than once a day, and after 2 for a daily or slower one. The alert keeps running and recovers without a message.
- After 7 days of nothing but failed runs, the alert pauses.
- The workspace can change these numbers as `alerts.failures` in `dipper.config.yaml`, with `settings.set`.

```yaml
# acme-dipper/dipper.config.yaml (excerpt)
alerts:
  quiet: { start: "22:00", end: "06:00" }
  failures: { intraday: 3, daily: 2, pause_after_days: 7 }
```

## History

`routine.runs` lists each check that ran, kept as [work](work.md) for 90 days: the time, whether it was true, was skipped or failed, the check's row, how far the data went, why a run failed or was skipped, and whether a message went out. The routine's page shows them to its owner.

## Making one

- Alerts have no commands or page of their own: they use the [`routine.*` commands and the Routines page](routines.md#interface-and-commands). `routine.preview` and `routine.from_dataset` are there for checks.
- The in-app agent creates an alert from plain words, such as "tell me when ROAS drops under 2", and asks before it does, as for any write.
- Claude and ChatGPT can make and manage alerts. On the analyst [profile](external-mcp.md#profiles) they can't make or change a routine that does more than check.
