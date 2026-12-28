# The guide

Dipper ships a guide for the people who use it: how Dipper builds a pipeline, and a page for each step from connecting a tool to making its data chartable. The pages are files in Dipper's own repo, [docs/guide](../docs/guide/how-dipper-builds-a-pipeline.md), so every client has them, and the agent reads the same pages people do. The spec in `concept/` is for whoever builds Dipper; the guide is for whoever uses it.

## The pages

- **Plain words.** A page is written for someone who has never built a data pipeline. It names the commands a step uses, and says what the person gets, never how the system does it.
- **An opening, then the page's own headings.** Under its title a page opens with a paragraph that says what the person gets, with no heading. After that, each heading names a task or a question that page answers. A page says what an action changes only where it changes something, beside the step that does it. End with Troubleshooting only when there are genuine failures or fixes to offer — lighter pages end naturally when the topic is done.
- **Callouts.** A paragraph that starts with a bold **Who can do this:** or **Warning:** is a callout, which the website draws as a card. How-to guides put **Who can do this:** straight after their opening; overview, orientation, and troubleshooting pages skip it when permissions belong naturally in the body instead.
- **Who it is for.** Each page says `for: everyone` or `for: developers` in its front matter. A developers' page is shown to developers and the support account, the people who build ([access](access.md#roles)), and answered as missing to anyone else, as a skill a person can't run is.
- **Its commands.** Each page lists the commands its steps use. A test fails when a page names a command Dipper doesn't have, or uses one in its text that it doesn't list.
- **Honest about holes.** Where a step can't be done from Dipper yet, such as loading a tool's history, the page says so under Troubleshooting and says who does it.
- **Dipper's commands only.** A page describes what a person does in Dipper. Instructions for running the connector library by hand belong in the [Dipper Connectors guide](../../connectors/README.md). The overview says what a workspace without Dipper Connectors can and can't do.

## Reading them

- **`docs.search`** finds up to six readable pages and six commands by task or name. Without a query it lists all readable pages, with each page's name, title and audience.
- **`docs.get`** loads one page as Markdown and lists its related commands separately. It answers a missing page and one the person can't read the same way.
- Both show commands the person's role and connection allow. Check workspace setup and access to the particular item before acting.
- Both are read commands for everyone, on every surface: the in-app agent, the CLI, and external MCP.
- **The agent reads before it explains.** Its rules tell it to load a step's page before it says how the step is done or who can do it, so its account of the path is the one written down.
- **The docs site** draws the same files as a website. Each Dipper server serves the copy built with its own version at `/docs`, so the articles describe the Dipper that client runs. The [Help page](interface.md#help) opens it. It holds no client data and needs no sign-in.
- Proposed: one hosted site where a reader picks the version.

## Agent guides

Articles explain Dipper to people. An agent guide teaches Dipper how to do a task well: what to inspect, which decisions need the person, how to combine commands and how to check the result. A [skill](skills.md) describes a job someone wants done and may use several guides.

- **Finding a guide.** `guide.list` gives names and short descriptions for this role and connection. The chat prompt includes this index, not the steps. `command.describe` can also point to relevant guides. Before a substantial build or redesign the agent reads the matching guide with `guide.get`, then others only as needed. A lookup or small edit doesn't require the whole guide.
- **Who gets which.** Everyone can consult `get-started`, `investigate-a-change`, `compare-periods`, `verify-a-number`, `choose-a-visualisation`, `arrange-home` and `configure-settings`, including on a read-only connection. Editors can use `build-a-dashboard`, `build-a-driver-tree`, `work-with-filters`, `build-a-spreadsheet`, `build-a-custom-component` and `build-a-custom-app`; an external connection offers `build-a-custom-app` only on the developer profile, which has the commands that write an app's code. People who can make notebooks, who are developers and editors with the `warehouse` scope, can use `build-a-notebook`. Developers and support can use `build-a-mart`, `build-a-cube` and `build-a-pipeline`. Admins and developers can use `manage-access`. Developers can use `schedule-loads` where load controls are available. The [external connection](external-mcp.md#profiles) must allow the work. An unavailable guide is answered as missing.
- **Investigating.** The agent investigates a change directly. It checks like periods and underlying counts, and separates a measured contribution from a possible cause. It can consult a specialist guide to reconcile conflicting numbers or choose a chart. A simple lookup doesn't start an investigation.
- **Working across tasks.** The pipeline guide starts from the data already available. It reads each step's public article with `docs.get` and consults the mart and cube guides when it reaches those tasks. A successful first load is enough to continue when refresh is manual.
- **Ownership.** The [Markdown files](../packages/core/src/guide/agents/) ship with Dipper. Each file's name identifies the guide. Its header gives a description, audience and the commands that recommend it. Guides don't appear in public articles, skill menus or MCP prompts. Clients can't replace or disable them. They aren't jobs to schedule or run. Their instructions never grant permissions or replace approvals.
