# Plugins

A plugin is a [built-in skill](skills.md#built-in-skills) folder that holds instructions for Dipper to set one named thing up for a brand: a data source, a subject's models and cubes, or a skill. A developer runs it, and the agent follows the instructions through the same commands as any other work.

A plugin is a skill folder and nothing else: one `SKILL.md`, with no manifest, no install record, no files of its own to copy, and no registry, and no code treats it as its own kind. What makes a built-in skill a plugin is what its steps do: they set one thing up, where another skill does a job such as an analysis, or builds whatever the person describes.

People read a plugin as "Instructions for Dipper to set up" and the thing it sets up.

Dipper ships no setup plugins. The Shopify sales plugin has been retired. Its published models and cubes belong to the client. Existing installs retain their Context links and still protect the sources they use: `source.remove` refuses while all of its models are in the client's dbt project. The Shopify connector is independent of the plugin. To get models and cubes for a subject, a developer asks Dipper to build them ([agent guides](guide.md#agent-guides)).

A plugin is named by what it sets up. One that sets up a subject is named by the subject, not by a source: `marketing-spend`, not `configure-ads`. Some subjects read several sources, such as marketing spend across ad platforms.

## The client owns what it makes

A plugin's steps draft models and cubes with `dbt.draft` and `cube.draft`, checked and published as any other change. Once published, the files are the client's, in its own repo. If Dipper's plugins went away, the client's models and cubes would keep working.

A plugin never takes over an existing file. The draft commands refuse a name already taken, and the agent stops and asks.

## Planned plugins

Planned plugins cover web conversion, margins, marketing spend against budget, then retention, returns, email and SMS, inventory, and profit, in that order. Budget is built as a target any metric can have, with marketing spend as its first use. A plugin that can sit on several sources, such as marketing spend, keeps its models on one plain shape and adds a small model per source that turns the source into that shape.
