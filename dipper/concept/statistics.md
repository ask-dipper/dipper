# Statistics

A small set of statistics commands answers the questions people ask about change and difference: whether two things move together, whether something is growing, whether a day is unusual, whether a change is real, what groups customers fall into, and what sets a group apart. The methods are fixed code, so the same question on the same data always gets the same answer, and the AI model explains a result instead of computing one.

## Commands

Each is a read command in the [registry](commands.md), so the in-app agent, Claude and ChatGPT through `run_read_command` ([external MCP](external-mcp.md)), and the CLI all reach it.

| Question | Command | Method |
|---|---|---|
| Are these two things related? | `stats.correlate` | Spearman rank correlation, with an optional lag ("spend this week against sales next week"). Both series are detrended first, so two things that both grow over time don't look related. |
| Is this growing over time? | `stats.trend` | Mann-Kendall test with Sen's slope, the seasonal version when the series has a weekly or yearly pattern. Returns the typical change per period. |
| Is this point unusual? | `stats.anomaly` | Removes the trend, and splits out the weekly or yearly pattern (STL) when the series has one, then measures each point's distance from the expected value with a median-based spread. Returns the expected range for every point, and the [events](business-context.md#events) that overlap each unusual one. |
| Did this change between two periods or groups? | `stats.compare` | The difference with a bootstrap interval, and a Mann-Whitney test for groups of rows. Periods follow the [date filter's](datasets.md) comparisons, such as same weekdays last year, or lined up by [event](business-context.md#events), such as this year's Black Friday sale against last year's. |
| What groups do these customers fall into? | `stats.cluster` | Standardized customer traits, k-means for 2 to 8 groups, with the number chosen by silhouette score. Each group is described by the traits that set it apart. |
| What sets these customers apart? | `stats.drivers` | Effect sizes for each trait between a group and everyone else, ranked, with p-values corrected for testing many traits at once. |

## Input

- A command takes the same query an app dataset uses ([datasets](datasets.md)), never numbers from the AI model. It runs the query itself, so values can't be misread or rounded on the way in, and the person's roles, groups, and masking apply as for any query ([access](access.md)).
- `stats.correlate`, `stats.trend`, `stats.anomaly`, and `stats.compare` take time series or grouped rows, within the 10,000-row limit of `query.run` ([row limits](datasets.md#row-limits)).
- `stats.cluster` and `stats.drivers` take one row per customer: the hashed customer key ([dimensions](metrics.md#dimensions)) and the traits to use, such as order count, average order value, first-order channel, and days since the last order. They read up to 200,000 customers, paged like `export.dataset`. A brand with more is sampled, and the result says so. The starter kit ships a customer mart and a `customers` cube with these traits ([starter kit](client-zero.md#starter-kit)).
- A series command needs one row per period. It refuses a series with a missing, repeated, or empty period instead of reading a gap as zero, and the error names the query and the periods so the agent can fix the query.
- Unfinished periods are left out unless the query asks for them, since a half-finished week looks like a drop.

## Result

Every command returns the same shape:

- **Verdict:** one or two sentences a person with no statistics can read, with rounded numbers and no test names, such as "Net revenue averaged 1,149 higher, but the difference could be chance."
- **Strength and confidence:** the measured effect and its p-value, and a few plain words for how sure the test is, such as "Clear difference" or "Could be chance."
- **Method:** its name, the number of data points, the settings it used, and notes on what it assumes.
- **Warnings:** in plain words: too little data, a period cut short, a sample instead of every customer, or many comparisons made.
- **Table:** the rows behind the verdict, such as the series with its expected range, which Dipper draws with governed components.

The agent's answer says what a result means in everyday words, with no method names. Each result's card sits under "View activity," beside the step that made it, for whoever wants to check. A script's results get the same cards, at most the last 10, with a count of the rest. Results carry the Analysis label, with the method's name on hover. The card shows the label, the plain confidence words, the verdict, any unusual periods, and the warnings. "How this was worked out" opens the method, the number of data points, the effect and p-value, the notes, the settings, and the table.

## Rules

- **Too little data gets no verdict.** Each command has a minimum, such as 8 complete periods for a trend or 3 seasons for a seasonal one. Below it, the verdict says the data can't answer yet.
- **Related isn't caused.** `stats.correlate` and `stats.drivers` always say that a relationship doesn't show a cause. The agent's instructions repeat this.
- **Usual doesn't mean unimportant.** When a move is within the metric's usual range, the agent says that without judging business impact. For an average or rate, check the underlying counts and group shares before saying what accounts for the move.
- **Many tests.** When the agent runs the same command on many pairs or traits in a conversation, it says how many it tried, so a chance finding isn't presented alone.
- **No single person in a group.** `stats.cluster` and `stats.drivers` return only group summaries. A group under 30 customers is merged or reported as "too small to describe."

## Runtime

- The methods run with SciPy, statsmodels, and scikit-learn in the [sandbox](sandbox.md), the same image and container limits as a code run. The command fetches the data from Cube, then starts a fresh run whose fixed script holds that data and calls no command, so the run holds no keys and reads nothing else. A stats call isn't a code run: it runs Dipper's script, never the agent's, and is not listed as one.
- The methods live in a Python package in `data-core`.
- Each call has 30 seconds to read its data from Cube, then a separate 30 seconds to calculate, counting the container's start. Starting a container and loading the libraries takes about 2 seconds of that.
- Each call gets its own container, and calls [take turns](sandbox.md#security) for one. A person runs one calculation at a time, and the server only as many as its processors and memory allow. The time a call waits for its turn doesn't count toward its 30 seconds.
- Client zero's fixture data plants known cases, such as a spike, a trend, a seasonal pattern, and separable customer groups, so tests check each command against a known answer.
