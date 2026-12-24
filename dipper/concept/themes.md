# Themes

A theme is a YAML file validated against a schema.

```yaml
# themes/acme.yaml
palette: ocean                 # a built-in palette, or 8 custom colors
```

- **Outputs.** One theme compiles to chart CSS variables.
- **Dipper tokens** beyond shadcn:
  - Good and bad colors instead of up and down. Each Cube measure declares `better: higher` or `better: lower` in its meta ([metrics](metrics.md)), and KPI and variance colors follow it. A KPI can set `better` itself, as for a derived dataset's column ([apps](apps.md#components)).
  - Eight series colors, plus an overflow gray. Values without a palette slot remain separate gray series; they are not summed into "Other," since averages, ratios, and distinct counts cannot be combined that way. Correct "Other" grouping is deferred until the query layer can preserve each metric's meaning.
  - Line, bar, and stacked bar charts in apps and chat admit at most 32 rendered series and 50,000 bucket-by-series cells, counting comparison series in both limits. The renderer checks these limits before expanding the chart matrix. Larger charts show the original current-period rows in a scrollable table with a notice asking for narrower filters. When a comparison exists, the notice says it is not shown in the table. Dataset row limits and CSV export remain unchanged.
  - A scatter plot admits at most 2,000 points. A larger one shows the table the same way. A group with more than 32 values, such as one point per state, colors nothing apart: every point takes one color, and its tooltip names its group.
  - Muted styles for prior-period and budget lines.
  - A numbers font, which must have tabular (equal-width) figures.
- **Stable series colors.** `colors.yaml` in the client repo maps dimension values to palette slots, not hex codes, so the mapping survives a retheme. Unlisted values take the next free slots. One chart can set its own series' slots over these ([series styles](apps.md#series-styles)).

  ```yaml
  # acme-dipper/colors.yaml
  visits.marketing_channel:
    Email: 1
    Paid social: 3
  ```

- **Validation.** Both light and dark mode must pass:
  - Each series color has at least 3:1 contrast against the chart background.
  - Series colors stay distinguishable under simulated common color blindness.
  - culori computes all three: WCAG contrast, color-blindness simulation, and the color distance that decides whether two colors are distinguishable.
- **Scope.** Each client has a default theme. `theme.palette.set` changes its palette, for admins: a built-in palette or 8 colors, refused with the reason when a check fails. It writes the theme file, or makes one for a client with none, and commits as the person.
- **Inside chat apps.** In Claude and ChatGPT, views follow the host's light or dark mode. Charts keep the client's palette, series colors, and good and bad colors.
