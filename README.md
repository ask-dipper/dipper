<!-- Storybook: Brand / Bird / With Name (light and dark). -->
<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/dipper-dark.png">
    <img src="docs/dipper.png" width="190" alt="Dipper">
  </picture>
</h1>

<p align="center"><strong>An agentic data platform for pulling, storing, analyzing and acting on your data, all in one place.</strong></p>

<p align="center">
  Ask Dipper to connect a source, build a dashboard or investigate a change in a metric.<br>
  Your team controls where the data lives, who can access it and what gets published.
</p>

<p align="center">
  <a href="#try-the-demo">Try the demo</a> ·
  <a href="docs/guide/welcome.md">Read the guide</a> ·
  <a href="https://github.com/orgs/ask-dipper/projects/1/views/1">Explore the roadmap</a>
</p>

> [!WARNING]
> **Public preview.** Dipper is early software that changes quickly. Expect bugs, edge cases
> and frequent breaking changes between releases, and read the [changelog](CHANGELOG.md)
> before you upgrade. When something breaks or looks wrong, please
> [open an issue](https://github.com/ask-dipper/dipper/issues/new/choose).

<!-- Storybook: Shell / App Shell / On an App, 1320 × 800 at 2x. -->

![Dipper’s Weekly sales dashboard showing net revenue, order count, sales by channel and notes on how each metric is calculated.](docs/weekly-sales.png)

## What you can do with Dipper

- **Bring your data together.** [Connect your tools](docs/guide/connect-a-tool.md), [load historical data](docs/guide/load-data.md) into your warehouse and [schedule updates](docs/guide/schedules.md).
- **Ask about a change.** Revenue is up 9%, but orders are down 7%. [Ask Dipper](docs/guide/ask-a-question.md) which products or sales channels explain the difference.
- **Build a dashboard from an answer.** [Save the chart](docs/guide/build-an-app.md), add filters and share it with your team. Changes stay in a draft until you publish.
- **Check what a number means.** [Trace net revenue](docs/guide/sources.md) back to the orders and refunds behind it.
- **Plan in a connected spreadsheet.** [Test different scenarios](docs/guide/spreadsheets.md) against the latest numbers from your warehouse without exporting a fresh report each time.

## Ask once or every Monday

Ask how many new customers you won last week. Then ask how many came back for a second order.
Dipper remembers the conversation, so you don’t have to repeat the dates or filters.

<!-- Storybook: Chat / Panel / Next Steps, cropped to the chat panel. -->
<p align="center">
  <img src="docs/ask.png" width="460" alt="Ask Dipper answers a question about new customers and offers to set an alert or repeat the question.">
</p>

Want the answer waiting for you every Monday? [Schedule a routine](docs/guide/routines.md).
If you only need to know when a number crosses a threshold, [set an email alert](docs/guide/alerts.md) instead.

Use Dipper on a laptop or desktop, or [connect Claude or ChatGPT](docs/guide/external-chat.md)
to ask questions on your phone. The same access rules apply wherever you ask.

## Try the demo

Can the team pack every order if a promotion lifts web sales by 25%? Try it with Acme,
a fictional brand. You don’t need to connect your store.

You need Node 24.11 or later, pnpm, uv, Git and Docker with Compose v2
([where to get them](DEVELOPMENT.md#run-it)). From a local copy of this repo, run:

```sh
pnpm install
pnpm demo
```

If something is missing, each command says what and how to fix it before it starts.
The first demo takes several minutes to load its data. Later ones that day keep it and start sooner.

Open [Promotion plan as Maya](http://127.0.0.1:5173/apps/promotion-plan?as=maya@acme.com).
Change **Plan B3** from 10% to 25% and check **Orders over capacity**.
[Compare your draft with Sam’s published view](DEVELOPMENT.md#try-acmes-promotion-plan).
For AI chat, use `pnpm demo --chat` instead. Keep the demo local.

## Self-host Dipper

[Set up a workspace](docs/new-client.md) with your existing warehouse or use
[Pipelines](pipelines/README.md) to [connect tools](docs/guide/connect-a-tool.md)
like Shopify, Klaviyo and Google Ads. You can also bring in [Google Sheets](docs/guide/google-sheets.md).
Pipelines lives in this repo and has [releases of its own](docs/release-policy.md), and it also works without Dipper.
Your team keeps its metric definitions, models and published dashboards as readable files in its own Git repository.

## Contributing

Dipper isn't accepting outside pull requests right now, but [issues](https://github.com/ask-dipper/dipper/issues)
are welcome. The team picks up tasks through the [contributing guide](CONTRIBUTING.md)
and can explore the [developer guide and repo map](DEVELOPMENT.md). See [what’s changed](CHANGELOG.md).

## License

Copyright 2026 Isaac Lyon.

Dipper and Pipelines are licensed under the [Apache License, Version 2.0](LICENSE). Third-party code keeps its own license,
such as [the MIT notice in `packages/charts`](packages/charts/LICENSE).
