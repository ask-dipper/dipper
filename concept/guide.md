# The guide

Dipper ships a guide for the people who use it: how Dipper builds a pipeline, and a page for each step from connecting a tool to making its data chartable. The pages are files in Dipper's own repo, [docs/guide](../docs/guide/how-dipper-builds-a-pipeline.md), so every client has them, and the agent reads the same pages people do. The spec in `concept/` is for whoever builds Dipper; the guide is for whoever uses it.

## The pages

- **Plain words.** A page is written for someone who has never built a data pipeline. It names the commands a step uses, and says what the person gets, never how the system does it.
- **An opening, then the page's own headings.** Under its title a page opens with a paragraph that says what the person gets, with no heading. After that, each heading names a task or a question that page answers. A page says what an action changes only where it changes something, beside the step that does it. End with Troubleshooting only when there are genuine failures or fixes to offer — lighter pages end naturally when the topic is done.
- **Callouts.** A paragraph that starts with a bold **Who can do this:** or **Warning:** is a callout, which the website draws as a card. Task guides put **Who can do this:** straight after their opening; overview, orientation, and troubleshooting pages skip it when permissions belong naturally in the body instead.
- **Who it is for.** Each page says `for: everyone` or `for: developers` in its front matter. A developers' page is shown to developers and the support account, the people who build ([access](access.md#roles)), and answered as missing to anyone else, as a skill a person can't run is.
- **Its commands.** Each page lists the commands its steps use. A test fails when a page names a command Dipper doesn't have, or uses one in its text that it doesn't list.
- **Honest about holes.** Where a step can't be done from Dipper yet, such as loading a tool's history, the page says so under Troubleshooting and says who does it.
- **Dipper's commands only.** A page describes what a person does in Dipper. Running [Pipelines](https://github.com/ask-dipper/pipelines) by hand is in Pipelines' own docs, so each repo's docs stand on their own. The overview says what a workspace without Pipelines can and can't do.

## Reading them

- **`docs.search`** finds up to six readable pages and six commands by task or name. Without a query it lists all readable pages, with each page's name, title and audience.
- **`docs.get`** loads one page as Markdown and lists its related commands separately. It answers a missing page and one the person can't read the same way.
- Both show commands the person's role and connection allow. Check workspace setup and access to the particular item before acting.
- Both are read commands for everyone, on every surface: the in-app agent, the CLI, and external MCP.
- **The agent reads before it explains.** Its rules tell it to load a step's page before it says how the step is done or who can do it, so its account of the path is the one written down.
- **The docs site** draws the same files as a website. Each Dipper server serves the copy built with its own version at `/docs`, so the articles describe the Dipper that client runs. The [avatar menu](interface.md#avatar-menu) opens it. It holds no client data and needs no sign-in.
- Proposed: one hosted site where a reader picks the version.

## The skill

`build-a-pipeline` is a [built-in skill](skills.md#built-in-skills) for developers and the support account. It holds the order of the steps, how to find where a workspace already is, the choices that are always the person's, and what Dipper can't do yet. It loads each step's page with `docs.get` as it reaches the step, so the detail lives in one place. When the tool doesn't support a schedule, or the person prefers to refresh by hand, the skill continues once the first load succeeds.
