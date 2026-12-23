# Settings

Settings is one area with two halves, opened from the avatar menu. Everyone sees **Your account**. Admins see **Workspace**; non-admin developers and Dipper's support account also see **Stack** there. Each page here is a view over files and commands described elsewhere in this spec, so the agent, the CLI, and the external MCP can make the same changes.

## Every setting is a command

Nobody edits a settings file to change how the workspace runs. `settings.list` gives every key of `dipper.config.yaml`, and every setting of `client.yaml` beside its sources and pipes, with what it does, its value, what holds without one, and who may change it. `settings.get` adds what its value may be. `settings.set` changes one or several.

- **Made from the schemas.** The list comes from the schema `dipper.config.yaml` is checked against and from what Pipelines' contract publishes, so a new key can be read and set with no command of its own.
- **Who.** Admins, developers, and Dipper's support account read them. Admins and developers change the week start, Home's defaults, AI models, alerts, and switched-off skills. Admins change the theme and the monthly amounts. Developers change the time zone, the dbt layers, and `client.yaml`. The support account changes any.
- **Checked whole, then committed.** The whole file is read as Dipper would read it before anything is saved, and the change commits as the person with comments and layout kept. A change to `client.yaml` is then loaded by Dagster, and put back when Dagster refuses it. The chat asks first.
- **What can't change says why.** The client's name, the file's version, and the warehouse are fixed once the stack is set up. `reporting_time_zone` can change only while no source or pipe is on, since loaded days would split.
- **The host raises AI use.** An admin may lower `usage.fair_use` and `usage.ceiling`. Raising one, or taking it away, is for the support account or someone running the CLI on the host's machine ([caps](models-and-usage.md#caps)).
- **Settings with commands of their own** keep them: the chart palette with `theme.palette.set`, one color with `theme.series.set`, one skill with `skill.switch`, and a source with [its own commands](connectors.md#changing-a-sources-settings).

## Your account

- **Profile.** Name, email, and avatar. The name can be changed here. The picture is the Google account's, and without one the avatar shows initials. The email comes from sign-in and can't be changed here. Role and groups are shown read-only, with the admin who can change them.
- **Appearance.** Light, Dark, or System, and an accent color from tested presets. Both apply to this browser only. Chart palettes are the workspace's, set by admins.
- **Tokens.** Personal API tokens ([external MCP](external-mcp.md)): create with a lifetime of 7, 30, or 90 days, see each once, see when each was last used, and revoke.

## Workspace

Admins only. Each change commits to the client repo or config like a publish, so the history is in git.

- **People.** Everyone who can sign in, each with their role, admin flag, groups, and scopes ([access](access.md#people-groups-and-scopes)). An admin changes each in place, and every change is saved as it is made, with the command the chat runs for it ([changing people and groups](access.md#changing-people-and-groups)). A person's groups and scopes are each one list to tick. A name the list lacks is added as a new group or scope only after the admin says what it is for and confirms. A scope that comes with one of the person's groups shows as held and isn't unticked here. An admin adds a person by email with a role, which also emails them an invite unless the admin unticks it ([invites](access.md#changing-people-and-groups)), and removes one after confirming. Someone who hasn't signed in yet says so on their row, with a button that sends the invite again. Ticking several people shows a bar that changes them together: into or out of a group, a scope given or taken, or a role. Nobody changes their own role or removes themselves, and Dipper's support account is read-only.
- **Groups and scopes.** Every group with what it is for, who is in it, and the scopes it carries, and every scope with what it shows and who holds it. An admin adds a group or a scope, changes what it says, renames or removes one that isn't built in after confirming ([renaming and removing a group](access.md#renaming-and-removing-a-group), [a scope](access.md#renaming-and-removing-a-scope)), and picks the scopes a group carries.
- **Usage.** The month's AI model use against its fair-use amount and ceiling, by person, and any overage ([models and usage](models-and-usage.md#caps)).
- **All alerts.** Every person's [alerts](alerts.md#access) with owner, schedule, state, and last run, with Pause and Remove. Results stay with the owner.
- **All tokens.** Every person's API tokens, with Revoke.
- **Stack.** The Dipper release and, when the workspace uses Pipelines, the pinned Pipelines version with update status and newer release notes (or unreleased changes for a nightly pin). Open to admins, developers, and Dipper's support account.
