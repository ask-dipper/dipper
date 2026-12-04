# Marketplace

The Marketplace is one page where everyone at a brand sees what Dipper can add to its workspace, and why each source of data loads. It has four sections: plugins, connectors, skills, and extensions. Only the Dipper team publishes to it. Every listing ships with Dipper or with Pipelines' standard library, so nothing on it is made for one brand.

Designed, then [deferred](../CONCEPT.md#deferred). A Storybook mockup compared three layouts, and this page describes the one chosen, the Storefront. The [build order](#build-order) says what ships first if the work starts again, and [#720](https://github.com/ask-dipper/dipper/issues/720) holds an issue for each step.

## Words

- **Plugin** is a [built-in skill folder](plugins.md) with instructions for Dipper to set one thing up: a data source, models and cubes, or a skill. A card says so in those words, such as "Instructions for Dipper to set up Shopify sales". Installing a plugin is running its skill in the chat.
- **Connector** is an outside tool Dipper loads from, such as Shopify, with its key and its sources. Shopify has 13 sources in Pipelines' standard library, such as orders, products, and sale costs, and each one loads only when it is turned on.
- **Extension** is something that adds a place to send numbers, such as Slack, or a kind of chart. None is built yet. It is not one of the agent runtime's extensions, which are parts of the agent ([agent runtime](agent-runtime.md)).

## Who does what

- **Everyone signed in** browses every section and every page, and asks for a plugin the brand doesn't have ([below](#asking-for-a-plugin)).
- **Developers** install and update plugins, add a tool's key, and turn sources on and off, as they do in the chat today ([access](access.md#roles)). Dipper's support account installs and updates plugins too.
- **Admins and developers** switch a skill on or off for the whole brand, and write the brand's own skills ([skills](skills.md#who-writes-them)).
- **Nobody turns a skill off for themselves only.** A skill exists so a job is done the same way for everyone who runs it.
- **Nobody removes an installed plugin from the page.** Its page says to contact Dipper support. Removing one can break the apps, alerts, and Home tiles built on its metrics, so it stays a support job for now.

## The page

The Marketplace is at `/marketplace` and opens from the [avatar menu](interface.md#avatar-menu). A heading says in one line what it holds. Under it are tabs: Everything, Plugins, Connectors, Skills, and Extensions. The tab is in the address, so a link opens the same tab.

- **Everything** shows the first row of each section, and "See all" opens that section's tab. When a plugin is ready to install or has an update, Everything leads with it and its action.
- **Each section's tab** shows all of the section.

### Plugins

Each plugin is a card: its icon and title, its status, one line on what it sets up, which starts "Instructions for Dipper to set up", and the tools it reads, such as "Reads Shopify".

A plugin's status for this brand is one of these:

- **Coming soon:** the Dipper team plans it and hasn't built it. The card says only that, with no button.
- **Needs a key:** a tool it reads has no key yet.
- **Not installed:** ready to install.
- **Installed.**
- **Update available:** the plugin's reference files, fitted to the brand, differ from the brand's copy ([improvements](plugins.md#improvements)). The agent sorts out which differences are the brand's own choices when it compares.

The coming-soon plugins are the planned ones in [plugins](plugins.md#the-plugins), in the same order. Each one is a promise to every brand, so a plugin joins that list only when the Dipper team means to build it.

### A plugin's page

Each plugin has a page at `/marketplace/plugins/<name>`.

- **Heading:** the icon, title, and status, then the tool, "by Dipper", and the plugin's one line. On the right is the one thing this person can do. A developer gets Install, Add key, or Update. Anyone else gets "Ask for this", with a line that says requests go to the brand's developers, unless the brand has no developer ([below](#asking-for-a-plugin)). An installed plugin has no button.
- **At a glance:** how many sources it reads, how many of those sources' tables it reads ("8 of 47 tables it reads"), how many tables it builds, how many metrics it has, and how many setup questions it asks.
- **An update** shows which files differ from the brand's copy. Anyone who isn't a developer also reads that the brand's developers can update it.
- **Tabs:**
  - **Overview:** the metrics it puts on Home, its other metrics, what they split by, and its sources, each marked as loading or as turning on at install. An installed plugin also says when its models were first published, and by whom, from the repo's history.
  - **Data:** for each source, the tables the plugin reads and the other tables the source brings, from Pipelines' contract ([connectors](connectors.md#what-a-source-loads)). Then the tables the plugin builds, each with what it holds.
  - **Metrics:** each cube with its metrics and what each one means, as the plugin ships them.
  - **Questions:** the setup questions, each with its usual answer.
- **A coming-soon plugin's page** says only that the plugin isn't available yet.

The page never installs or changes anything by itself, since each step needs the checks and answers the chat already asks for. Install opens the chat on the plugin's [setup](plugins.md#setting-a-plugin-up), which turns on missing sources, asks the questions, drafts and checks the files, and publishes them. Update opens the chat on the same skill to bring the brand up to date ([improvements](plugins.md#improvements)). Add key opens the tool's [key form](connectors.md#the-key).

One thing a plugin's `SKILL.md` front matter gains for the page: its icon and color.

### Connectors

Each tool in Pipelines' standard library, the connector its contract names for each source ([connectors](connectors.md#the-standard-library)), is a tile with its logo and one line on where it stands, such as "3 of 13 sources loading", "Key set, nothing loading", or "No key". A tile also says when the tool loads a source that nothing reads.

A tool's page, at `/marketplace/connectors/<tool>`, says whether its key is set, with Add key for a developer. Then each source has a card with:

- whether it loads, what it holds, and its fastest schedule.
- **Why it loads:** the installed plugins that read it, who turned it on and when, and the brand's own models that read it.
- **"Nothing reads it"** when it loads and no installed plugin or brand model reads it, so a developer can turn it off.
- the plugins that could read it, each a link to its page.

For a developer, a source that no installed plugin reads has Turn on or Turn off. Turn on opens the chat, which asks for the source's settings and adds it with `source.add` ([connectors](connectors.md#adding-an-api-source)). Turn off asks first, then removes it with `source.remove` ([commands](#commands)). A source an installed plugin reads stays on while the plugin is installed.

- **Who turned a source on** comes from the client repo's history: the commit that added the source's block to `client.yaml`. Where the history doesn't say, the card leaves it out.
- **What reads a source** comes from the brand's dbt project, as "Used by" does on the [Data page](interface.md#data-page).

The last tile, **Build a connector**, is for a tool the library doesn't cover. For a developer it opens the chat to draft a [custom pipe](connectors.md#adding-an-api-source). Anyone else reads that the brand's developers build connectors.

### Skills

This section lists the skills Dipper ships: the [built-in skills](skills.md#built-in-skills) other than plugins, which have their own section. Each card has the skill's title, what it does, who can run it, and a switch.

- **The switch** turns the skill on or off for everyone at the brand. Admins and developers flip it with `skill.switch`, which changes `skills.off` in `dipper.config.yaml` and commits as the person. Anyone else sees whether it is on.
- **The brand's own skills** aren't listed. They belong to the brand, not Dipper, and the `/` menu and search already list them.
- **Create a skill,** the last card, opens the chat to draft a skill for an admin or a developer ([who writes them](skills.md#who-writes-them)). Anyone else reads that the brand's admins and developers write skills.

### Extensions

None is built. For now the one card is Slack, which says Coming soon, with no button: Slack is [deferred](../CONCEPT.md#deferred). A card has a title, one line on what it does, and its kind, such as Send. Each extension listed is a promise to every brand, like the coming-soon plugins.

## Asking for a plugin

Someone who can't install a plugin presses "Ask for this" on a plugin that is available and not installed. A box asks what it's for, which is optional. The request goes to the brand's developers, not to Dipper's support account, so it stays inside the brand. The form says who will see it before it's sent.

- `plugin.request` emails it to each developer, with the person's name, the plugin, and their note. It uses the sender that [alerts](alerts.md) and invites use. In-app notifications are [deferred](../CONCEPT.md#deferred).
- At a brand with no developer, there is no button. The page says the brand has no developer to install plugins yet, and that an admin can add one.
- Once a person has asked, the button says so and doesn't send again.
- Coming-soon plugins and extensions have no button, since there is nothing to install yet.

## Commands

Only `source.remove` is built. None is on [external MCP](external-mcp.md), which is for asking about the data.

- **`marketplace.list`** gives every listing and where each one stands for this brand: plugins with their status, tools with their key and sources, Dipper's skills with their switches, and extensions. It's for anyone signed in, from the web, the chat, and the CLI. It reads files and `client.yaml`, never the warehouse, and gives no key.
- **`marketplace.get`** gives one plugin's page or one tool's page, with the same access as `marketplace.list`.
- **`plugin.request`** emails a request for a plugin to the brand's developers. It's for anyone who can't install the plugin, and it's refused at a brand with no developer.
- **`skill.switch`** turns a built-in skill on or off for the whole brand. It's for admins and developers.
- **`source.remove`** turns a source off ([connectors](connectors.md#turning-a-source-off)). It removes the source's block from `client.yaml`, commits as the person, and has Dagster load the client again. Pipelines then drops the source's jobs and schedules and stops building its staging tables. It's for developers, like `source.add`, and it's refused while an installed plugin or a brand model reads the source, or while a run of the source's jobs is queued or running, since a queued run can't start once its job is gone. The tables it loaded stay in the warehouse until `source.data.remove` deletes them ([connectors](connectors.md#removing-a-sources-data)).

## Build order

Each piece ships on its own.

1. **Browse.** The page, its tabs, and the plugin and tool pages, with `marketplace.list` and `marketplace.get`. Install, Update, and Add key open the chat flows that exist today. Each skill's switch shows whether it is on.
2. **Why a source loads.** Who turned each source on, what reads it, "Nothing reads it", and Turn off with `source.remove`.
3. **Skills.** `skill.switch`.
4. **Asking for a plugin.** `plugin.request`, by email to each developer.
