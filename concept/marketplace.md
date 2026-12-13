# Discover

**Planned, not shipped.** [Discover, #340](https://github.com/ask-dipper/dipper/issues/340). This replaces the deferred Marketplace design. The design reference is Storybook’s **Prototypes → Discover** in the full shell, with made-up Acme data. The prototype simulates chat, sharing, setup and persistence. It does not publish, contact developers or grant real access.

## The page

**Discover** sits beside Home and Apps in the [top bar](interface.md#top-bar). Apps is where people open their dashboards. Discover is where they find possibilities and keep reusable work. It is distinct from the [search command](metrics.md) named `discover`.

- **Explore** opens first. Browse featured collections, app templates, the question gallery, routines, alerts, skills, connectors and data models. Search or narrow by category. Show who made each item, including Dipper presets, the brand’s own work and personal or shared work. Say what is ready, already set up, missing or needs a developer. Saving for later is private and runs nothing.
- **Library** is not a second view of the full catalogue. It holds what someone has made, saved, started or received. Filter by Mine, Shared with me, the organisation, In progress, Completed, Saved for later and For review. A draft can be both Mine and In progress. Show approvals and dependency requests only to people entitled to see them. Link to the actual app, routine or alert rather than creating another copy of its controls.
- **New** starts a conversation about a skill, app template, collection, question, routine or alert. Inside a category, name the action, such as New skill. Start privately, name the intended audience and review before sharing. Connectors and data models use developer setup instead. A [Context template](context.md#notes-and-the-library) starts a blank note of a fixed type. It does not publish an existing note.
- **Details** explain what the item does, how it works and who can access it, with headings specific to the item. Give the main action priority. Put secondary actions like copying, saving and attaching files below a divider. Use the normal chat panel beside the item. Do not offer a layout switcher.

## What carries over

Sharing the live item shares its shared notes automatically. Using a template or copying an item starts clean: no inherited notes, links to those notes, approvals or verification. Personal notes stay private in either case. See [Context ownership](context.md#access-and-lifecycle).

## Collections

A collection groups things that solve one problem, such as avoiding stockouts. It has a full page and a definition of done. Preview the results, dependencies and permissions before starting. Each result links to the item that supplies it. Show the collections an item belongs to on its detail view.

- Keep a durable checklist for each started collection, outside the chat. Resume from Library or a new conversation. Offer to reuse an existing app, with the same icons and colours as Apps. Record the choice, any skipped optional steps and outstanding requests. Generate the downloadable Markdown checklist from that same record. A decision can live in Context and link back to the started collection. Editing a note cannot complete a step.
- A missing source or model can put a step into **Waiting on developer**. Preserve the request across visits, show it to developers for review and allow independent work to continue. Fulfilling a dependency makes setup possible; it does not verify the result.
- A person checks each result after seeing it work. A configured low-stock alert is not proof that its test warning identified the right products. Show progress against included steps only. Mark **Complete** with a check in Explore and Library when every included result is verified. Reopen the checklist to revise a choice. This is separate from [verifying a note](context.md#verification).

## Templates and questions

- **App templates** open a dashboard preview with sample data and working filters. Use template makes a separate, editable private draft in one action for someone who can create an app. Keep the layout and choices, not the sample data or the original’s access. Offer optional customisation with Dipper. Follow the normal [app draft and publishing rules](edit-lifecycle.md). New app template can start from scratch or reuse an existing app without changing it.
- **Questions** open directly in chat when the data is available. Do not install anything. Explain missing dependencies instead of sending a question that cannot run.
- **Routines and alerts** show a sample result and offer a one-time trial without scheduling. Set up through chat, confirm the schedule or condition and leave ongoing controls with [routines](routines.md) and [alerts](alerts.md). Alerts open in a side panel. Sharing an example does not share a live schedule.

## Data models

A collection describes an outcome; a data model defines numbers people can use across reports. Show how the numbers are defined, inputs and what else they enable. [Plugins](plugins.md) are setup instructions behind the scenes, not a category or a new registry. A developer follows the usual setup, review and update process. Existing support permissions still apply.

Show missing credentials or sources, ready for setup, installed and update available where relevant. On a model’s page, show the metrics and splits, source tables read and tables built, setup questions and defaults, and who first published it when known. For an update show the differing files, preserving the brand’s own choices. Link to key entry without showing secrets. Only explicitly planned work may appear as coming soon, without an action. Do not offer casual removal of a dependency.

## Connectors

Each tool in Pipelines' standard library, the connector its contract names for each source ([connectors](connectors.md#the-standard-library)), is a tile with its logo and one line on where it stands, such as "3 of 13 sources loading", "Key set, nothing loading", or "No key". A tile also says when the tool loads a source that nothing reads.

A tool's page says whether its key is set, with Add key for a developer. Then each source has a card with:

- whether it loads, what it holds, and its fastest schedule.
- **Why it loads:** the data models that read it (including those set up by plugins), who turned it on and when.
- **"Nothing reads it"** when it loads and no installed plugin or brand model reads it, so a developer can turn it off.
- the data models and other items that could use it, each with a link to its page.

For a developer, a source that no installed plugin reads has Turn on or Turn off. Turn on opens the chat, which asks for the source's settings and adds it with `source.add` ([connectors](connectors.md#adding-an-api-source)). Turn off asks first, then removes it with `source.remove` ([commands](#requests-and-commands)). Refuse removal while a model or installed plugin depends on it or a run is queued or running.

- **Who turned a source on** comes from the client repo's history: the commit that added the source's block to `client.yaml`. Where the history doesn't say, the card leaves it out.
- **What reads a source** comes from the brand's dbt project, as "Used by" does on the [Data page](interface.md#data-page).

The last tile, **Build a connector**, is for a tool the library doesn't cover. For a developer it opens the chat to draft a [custom pipe](connectors.md#adding-an-api-source). Anyone else reads that the brand's developers build connectors.

## Skills

Show built-in, brand, personal and shared skills in a side panel with the method, audience and enabled state. This extends [today’s skill rules](skills.md#who-writes-them).

- Owners manage personal skills and can share a live version with people or groups. They retain editing rights. Recipients run the latest version with their own access. Turning off a shared skill affects its audience. Review changes before applying them.
- A private copy is independent: no shared permissions, attached files or future edits follow it. Dipper presets are copied rather than edited in place.
- Ask for organisation-wide approval, withdraw the request, or review it as an admin or developer. Admins and developers manage organisation-wide skills and switches, not other people’s private work.

## Requests and commands

Explain who will receive a request before it is sent. Keep it inside the brand, prevent duplicates and show the status. If there is no developer, say that an admin can add one. A durable request and its review are distinct from any optional notification. Delivery is not settled by the prototype.

Use the same permission-checked commands from the app and chat. Listing and detail reads must filter by the caller’s access. Reuse the existing setup commands, key form and [source removal safeguards](connectors.md#turning-a-source-off). Removing a source is not deleting its data. The old Marketplace command names and email-only request flow were proposals, not a shipped contract.
