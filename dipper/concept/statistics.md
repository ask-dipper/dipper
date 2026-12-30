# Statistics

Ten [functions](functions.md) ship with Dipper for the questions people ask about change and difference. They are ordinary functions with tested methods, so the same question on the same data gets the same answer, and the AI model explains a result instead of computing one. Anyone can read their source and copy it into a function of their own.

## The ten

Each is `builtins.stats.<name>`, takes one table (`compare_rows` takes two), and names its columns by argument.

| Question | Function | Method |
|---|---|---|
| Is this growing or shrinking? | `trend` | Mann-Kendall test with Sen's slope, within each part of the season when there is one. |
| Is anything unusual? | `anomaly` | Distance from the expected value, after the trend and any weekly or yearly pattern (STL). Judges single periods, stretches of them, or, with no time, rows against their peers. |
| Do groups really differ? | `test_difference` | Welch's t-test between groups of rows. Periods are groups too. |
| What natural groups are there? | `cluster` | K-means on scaled columns, with an encoding for each and the number of groups at the elbow unless one is given. |
| Which traits set one group apart? | `explain_difference` | Effect sizes for each trait between groups, ranked. |
| Which parts moved a total or an average? | `explain_change` | Splits the change between two periods by part, and an average's into rate and mix. The parts add up to the change. |
| How much does each factor go with an outcome? | `explain_factors` | Regression with every factor at once, over rows or over time with lags. |
| What outcome goes with these factor values? | `predict_outcome` | The same regression, with a likely range, checked on rows it hasn't seen. |
| Do two tables agree, row by row? | `compare_rows` | Pairs rows by the columns that name them, then lists rows only one table has and values that differ. Exact, with a tolerance for numbers when one is given. A key that repeats is listed, never paired. |
| What goes together? | `affinity` | How much more often two items share a basket than chance would have it. |

`trend`, `anomaly`, and `test_difference` take a `by` column to answer for many groups at once. There is no forecast: `predict_outcome` answers "what if" from factors a person gives, never what next month will be.

## Input

Any table a query gives: no named cube, key, or one row per customer is needed. Results can keep every row, such as each customer with its group. [Time series](functions.md#time-series) have the one check every function's tables get.

## Result

Each returns a summary a person with no statistics can read, warnings, and its tables ([functions](functions.md#result)). The agent's answer says what a result means in everyday words, with no method names.

## Rules

- **Too little data gets no verdict.** Below a function's minimum, such as 8 periods for a trend, the summary says the data can't answer yet.
- **Related isn't caused.** The functions that explain never claim a cause, and the agent's instructions repeat this.
- **Usual doesn't mean unimportant.** When a move is within the metric's usual range, the agent says that without judging business impact.
- **Many tests.** A function that checks many groups, traits, or factors at once raises its bar to match and says how many it checked. When the agent runs one many times in a conversation, it says how many it tried.

## Runtime

SciPy, statsmodels, and scikit-learn in the [sandbox](sandbox.md), the same image and container limits as a code run. The functions live in `packages/data-core`. Each run gets its own container and [takes its turn](sandbox.md#security) for one. Client zero's fixture data plants known cases, such as a spike, a trend, and separable customer groups, so tests check each function against a known answer.
