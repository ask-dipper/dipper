<!-- Storybook: Brand / Bird / With Name (light and dark). -->
<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="dipper/docs/dipper-dark.png">
    <img src="dipper/docs/dipper.png" width="190" alt="Dipper">
  </picture>
</h1>

<p align="center"><strong>Dipper brings your company’s data together, turns it into something useful and sends it where it’s needed.</strong></p>

<p align="center">
  Dipper is an open-source data platform you can self-host.<br>
  Load data from the tools you use, shape it into tables and metrics your team agrees on,
  then use it in dashboards, spreadsheets, alerts and chat.
</p>

<p align="center">
  <a href="#try-the-demo">Try the demo</a> ·
  <a href="dipper/docs/guide/welcome.md">Read the guide</a> ·
  <a href="connectors/README.md#sources">Browse connectors</a>
</p>

<!-- Storybook: Shell / App Shell / On an App, 1320 × 800 at 2x. -->

![Dipper’s Weekly sales dashboard showing net revenue, order count, sales by channel and how each metric is calculated.](dipper/docs/weekly-sales.png)

## One job, many uses

Bring data in, shape it, send it out. A sales dashboard works that way: orders come in from
Shopify, become a table and a few metrics, and go out as charts. Scoring which customers might
leave and sending those scores to your email tool is the same job with a different ending.

Dipper does the first two steps today, and sends results to people through dashboards,
spreadsheets, alerts and chat. Chat can also use tools in services you connect, such as a helpdesk.
Sending a whole table to another tool on a schedule isn’t built yet. See
[what Dipper is for](dipper/CONCEPT.md#what-dipper-is-for).

## “Why is revenue up when orders are down?”

[Ask Dipper](dipper/docs/guide/ask-a-question.md) to break down last week’s sales by product
and channel. Then ask, “What if we leave out wholesale?” Dipper remembers the dates and
filters. You can [trace net revenue](dipper/docs/guide/sources.md) back to the orders and
refunds behind it.

- **Share the answer.** [Save the chart to a dashboard](dipper/docs/guide/build-an-app.md)
  and add a channel filter. Your changes stay in a draft until you publish.
- **Keep an eye on it.** [Run the same question every Monday](dipper/docs/guide/routines.md)
  or [get an email](dipper/docs/guide/alerts.md) when a number crosses a threshold.
- **Plan the next promotion.** [Try different sales forecasts in a spreadsheet](dipper/docs/guide/spreadsheets.md)
  that reads from your warehouse. No fresh export each week.

<!-- Storybook: Chat / Panel / Next Steps, cropped to the chat panel. -->
<p align="center">
  <img src="dipper/docs/ask.png" width="460" alt="Dipper answers a question about new customers and offers to set an alert or repeat the question.">
</p>

## Bring your data

Use your existing warehouse or [connect a tool](dipper/docs/guide/connect-a-tool.md).
Dipper comes with [**Dipper Connectors**](connectors/README.md), a standard library for
Shopify, Klaviyo, Google Ads, Google Sheets and [more](connectors/README.md#sources).
[Load historical data](dipper/docs/guide/load-data.md) and [schedule updates](dipper/docs/guide/schedules.md)
from Dipper. The library includes staging models that turn raw data into tables you can build on.

Your team controls where data lives, who can see it and what gets published. Metric
definitions, models and dashboards live in your own Git repository. The same access rules
apply in the app and when you [ask through Claude or ChatGPT](dipper/docs/guide/external-chat.md).

## Try the demo

Can the team pack every order if a promotion lifts web sales by 25%? Try it with Acme,
a fictional brand. You don’t need to connect a store.

You need Node 24.11 or later, pnpm, uv, Git and Docker with Compose v2
([where to get them](dipper/DEVELOPMENT.md#run-it)). From a local copy of this repo, run:

```sh
cd dipper
pnpm install
pnpm demo
```

If something is missing, each command says what and how to fix it before it starts.
The first demo takes several minutes to load its data. Later ones that day keep it and start sooner.

Open [Promotion plan as Maya](http://127.0.0.1:5173/apps/promotion-plan?as=maya@acme.com).
Change **Plan B3** from 10% to 25% and check **Orders over capacity**.
[Compare your draft with Sam’s published view](dipper/DEVELOPMENT.md#try-acmes-promotion-plan).
For AI chat, use `pnpm demo --chat` instead. Keep the demo local.

## Self-host Dipper

[Set up a workspace](dipper/docs/new-client.md) or [explore the developer guide](dipper/DEVELOPMENT.md).

> [!WARNING]
> **Public preview.** Expect bugs and breaking changes between releases.
> Read the [changelog](dipper/CHANGELOG.md) before upgrading.
> If something breaks or looks wrong, please [open an issue](https://github.com/ask-dipper/dipper/issues/new/choose).

## Contributing

[Issues](https://github.com/ask-dipper/dipper/issues) are welcome. We’re not accepting outside
pull requests right now. See the [roadmap](https://github.com/orgs/ask-dipper/projects/1/views/1)
and [contributing guide](.github/CONTRIBUTING.md).

## License

Copyright 2026 Isaac Lyon.

Dipper is licensed under the [Apache License, Version 2.0](LICENSE). Third-party code keeps
its own license, including [the MIT notice in `packages/charts`](dipper/packages/charts/LICENSE).
