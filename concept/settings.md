# Settings

Settings is one area with two halves, opened from the avatar menu. Everyone sees **Your account**. Admins see **Workspace**; non-admin developers and Dipper's support account also see **Stack** there, and non-admin developers see **MCP servers** too. Each page here is a view over files and commands described elsewhere in this spec, so the agent, the CLI, and the external MCP can make the same changes.

## Your account

- **Profile.** Name, email, and avatar. The name can be changed here. The picture is the Google account's, and without one the avatar shows initials. The email comes from sign-in and can't be changed here. Role and groups are shown read-only, with the admin who can change them.
- **Appearance.** Light, Dark, or System, and an accent color from tested presets. Both apply to this browser only. Chart palettes are the workspace's, set by admins.
- **Tokens.** Personal API tokens ([external MCP](external-mcp.md)): create with a lifetime of 7, 30, or 90 days, see each once, see when each was last used, and revoke.
- **MCP sign-ins.** The outside [MCP servers](mcp-servers.md) the workspace added. A person signs in to each as themselves, signs out, and tightens what its tools may do for them. A choice looser than the workspace's limit isn't possible.

## Workspace

Admins only, but for MCP servers and Stack. Each change commits to the client repo or config like a publish, so the history is in git.

- **People.** Everyone who can sign in, each with their role, admin flag, groups, and scopes ([access](access.md#people-groups-and-scopes)). An admin changes each in place, and every change is saved as it is made, with the command the chat runs for it ([changing people and groups](access.md#changing-people-and-groups)). A person's groups and scopes are each one list to tick. A name the list lacks is added as a new group or scope only after the admin says what it is for and confirms. A scope that comes with one of the person's groups shows as held and isn't unticked here. An admin adds a person by email with a role, which also emails them an invite unless the admin unticks it ([invites](access.md#changing-people-and-groups)), and removes one after confirming. Someone who hasn't signed in yet says so on their row, with a button that sends the invite again. Ticking several people shows a bar that changes them together: into or out of a group, a scope given or taken, or a role. Nobody changes their own role or removes themselves, and Dipper's support account is read-only.
- **Groups and scopes.** Every group with what it is for, who is in it, and the scopes it carries, and every scope with what it shows and who holds it. An admin adds a group or a scope, changes what it says, renames or removes one that isn't built in after confirming ([renaming and removing a group](access.md#renaming-and-removing-a-group), [a scope](access.md#renaming-and-removing-a-scope)), and picks the scopes a group carries.
- **Usage.** The month's AI model use against its fair-use amount and ceiling, by person, and any overage ([models and usage](models-and-usage.md#caps)).
- **All alerts.** Every person's [alerts](alerts.md#access) with owner, schedule, state, and last run, with Pause and Remove. Results stay with the owner.
- **All tokens.** Every person's API tokens, with Revoke.
- **MCP servers.** The outside [MCP servers](mcp-servers.md) the chat can use: add one Dipper knows or any other by its address, change or remove it, and save its shared key or client secret, which nobody can read again. For each server, one setting covers the tools that only read and one covers the rest, and a single tool can have its own ([what may run](mcp-servers.md#what-may-run)). It shows the redirect address to register with a provider. Open to admins and developers.
- **Stack.** The Dipper release and, when the workspace uses Pipelines, the pinned Pipelines version with update status and newer release notes (or unreleased changes for a nightly pin). Open to admins, developers, and Dipper's support account.
