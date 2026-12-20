---
title: Follow a number to its source
for: everyone
commands: [lineage.get]
---

# Follow a number to its source

Before you put a number in front of your board, you want to know where it came
from. Dipper lets you trace a chart or metric back through the model, cube and
source that feed it, and see what depends on a number before someone changes it.

**Who can do this:** Everyone can ask Dipper in chat about a chart or metric or
view a metric's definition on the Metrics page. Developers can also inspect
end-to-end lineage on the **Data** page.

## Check a chart or metric

1. On a chart's **⋯** menu, choose **Ask about this** to open chat with that
   chart selected and ask where the number comes from or what feeds it.
2. On the **Metrics** page, select a metric to read its definition, source and
   guidance.
3. If you are a developer, open **Data** from the account menu (or press **G**
   then **D**) and switch the view toggle to **lineage** to trace connections
   from raw tables through staging, intermediate, models, cubes, apps, alerts
   and Home. See [Explore tables and lineage on the Data page](browse-data.md).

## Troubleshooting

- **The trail stops early.** You’ve reached something you don’t have access to.
  Ask an admin if you need to see further.
