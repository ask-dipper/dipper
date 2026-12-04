# The guide

Dipper ships a guide for the people who use it: how Dipper builds a pipeline, and a page for each step from connecting a tool to making its data chartable. The pages are files in Dipper's own repo, [docs/guide](../docs/guide/how-dipper-builds-a-pipeline.md), so every client has them, and the agent reads the same pages people do. The spec in `concept/` is for whoever builds Dipper; the guide is for whoever uses it.

## The pages

- **Plain words.** A page is written for someone who has never built a data pipeline. It names the commands a step uses, and says what the person gets, never how the system does it.
- **The same five headings on every page,** in this order: What you get, Who can do it, Steps, What changes and where, If it goes wrong. So a person and the agent find the same thing in the same place.
- **Who it is for.** Each page says `for: everyone` or `for: developers` in its front matter. A developers' page is shown to developers and the support account, the people who build ([access](access.md#roles)), and answered as missing to anyone else, as a skill a person can't run is.
- **Its commands.** Each page lists the commands its steps use. A test fails when a page names a command Dipper doesn't have, or uses one in its text that it doesn't list.
- **Honest about holes.** Where a step can't be done from Dipper yet, such as loading a tool's history, the page says so under "If it goes wrong" and says who does it.
- **Dipper's commands only.** A page describes what a person does in Dipper. Running [Pipelines](https://github.com/ask-dipper/pipelines) by hand is in Pipelines' own docs, so each repo's docs stand on their own. The overview says what a workspace without Pipelines can and can't do.

## Reading them

- **`guide.list`** lists the pages the person may read: each one's name, title, who it is for, and its commands.
- **`guide.get`** loads one page as Markdown.
- Both are read commands for everyone, on every surface: the in-app agent, the CLI, and external MCP.
- **The agent reads before it explains.** Its rules tell it to load a step's page before it says how the step is done or who can do it, so its account of the path is the one written down.
- Not built yet: a Help page in the web app that draws the same files.

## The skill

`build-a-pipeline` is a [built-in skill](skills.md#built-in-skills) for developers and the support account. It holds the order of the steps, how to find where a workspace already is, the choices that are always the person's, and what Dipper can't do yet. It loads each step's page with `guide.get` as it reaches the step, so the detail lives in one place. When the tool doesn't support a schedule, or the person prefers to refresh by hand, the skill continues once the first load succeeds.
