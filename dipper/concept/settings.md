# Settings

Settings is one area with two halves, opened from the avatar menu. Everyone sees **Your account**. Admins see **Workspace**; non-admin developers and Dipper's support account also see **Stack** there, and non-admin developers see **MCP servers** too. Each page here is a view over files and commands described elsewhere in this spec, so the agent, the CLI, and the external MCP can make the same changes.

## Every setting is a command

Nobody edits a settings file to change how the workspace runs. `settings.list` gives every key of `dipper.config.yaml`, and every setting of `client.yaml` beside its sources and pipes, with what it does, its value, what holds without one, and who may change it. `settings.get` adds what its value may be. `settings.set` changes one or several.

- **Made from the schemas.** The list comes from the schema `dipper.config.yaml` is checked against and from what Dipper Connectors' contract publishes, so a new key can be read and set with no command of its own.
- **Who.** Admins, developers, and Dipper's support account read them. Admins and developers change the week start, Home's defaults, alerts, and switched-off skills. Admins change the theme and the AI models. Developers change the time zone, the dbt layers, and `client.yaml`. The support account changes any.
- **Checked whole, then committed.** The whole file is read as Dipper would read it before anything is saved, and the change commits as the person with comments and layout kept. A change to `client.yaml` is then loaded by Dagster, and put back when Dagster refuses it. The chat asks first.
- **What can't change says why.** The client's name, the file's version, and the warehouse are fixed once the stack is set up. `reporting_time_zone` can change only while no source or pipe is on, since loaded days would split.
- **Fair use is the host's.** `usage.fair_use`, what the workspace's plan includes, changes only for the support account or someone running the CLI on the host's machine ([caps](models-and-usage.md#caps)).
- **Settings with commands of their own** keep them, and `settings.set` names the command: the regular and fast models with `ai.models.set`, AI providers with `ai.provider.save`, and spending limits with `usage.limits.set`, since each checks a key, a price, or a person. So do the chart palette with `theme.palette.set`, one color with `theme.series.set`, one skill with `skill.switch`, and a source with [its own commands](connectors.md#changing-a-sources-settings).

## Your account

- **Profile.** Name, email, and avatar. The name can be changed here. The picture is the Google account's, and without one the avatar shows initials. The email comes from sign-in and can't be changed here. Role and groups are shown read-only, with the admin who can change them.
- **Appearance.** Light, Dark, or System, and an accent color from tested presets. Both apply to this browser only. Chart palettes are the workspace's, set by admins.
- **Tokens.** Personal API tokens ([external MCP](external-mcp.md)): create with a lifetime of 7, 30, or 90 days, see each once, see when each was last used, and revoke.
- **Apps and devices.** The address that connects Dipper to Claude or ChatGPT ([external MCP](external-mcp.md)), the apps the person lets act as them, each with its website, what it may do, and a Disconnect button, and the browsers and CLIs they are signed in on, each with Sign out ([access](access.md#sign-ins-and-connected-apps)).
- **MCP sign-ins.** The outside [MCP servers](mcp-servers.md) the workspace added. A person signs in to each as themselves, signs out, and tightens what its tools may do for them. A choice looser than the workspace's limit isn't possible.

## Workspace

Admins only, but for MCP servers and Stack. Each change commits to the client repo or config like a publish, so the history is in git.

- **People.** Everyone who can sign in, each with their role, admin flag, groups, and scopes ([access](access.md#people-groups-and-scopes)). An admin changes each in place, and every change is saved as it is made, with the command the chat runs for it ([changing people and groups](access.md#changing-people-and-groups)). A person's groups and scopes are each one list to tick. A name the list lacks is added as a new group or scope only after the admin says what it is for and confirms. A scope that comes with one of the person's groups shows as held and isn't unticked here. An admin adds a person by email with a role, which also emails them an invite unless the admin unticks it ([invites](access.md#changing-people-and-groups)), and removes one after confirming. Someone who hasn't signed in yet says so on their row, with a button that sends the invite again. Ticking several people shows a bar that changes them together: into or out of a group, a scope given or taken, or a role. Nobody changes their own role or removes themselves, and Dipper's support account is read-only.
- **Groups and scopes.** Every group with what it is for, who is in it, and the scopes it carries, and every scope with what it shows and who holds it. An admin adds a group or a scope, changes what it says, renames or removes one that isn't built in after confirming ([renaming and removing a group](access.md#renaming-and-removing-a-group), [a scope](access.md#renaming-and-removing-a-scope)), and picks the scopes a group carries.
- **AI and API keys.** Everything the workspace sets for its APIs, in one page at `/settings/api`. No key ever comes back to it.
  - **What to do next.** While chat can't answer, one line at the top says why, with the button that fixes it, such as "Add Anthropic key" or "Turn on chat". It tells chat nobody set up from chat an admin turned off.
  - **Models.** Once chat is set up, a switch turns it off for everyone and on again, and says what stops. Turning it off asks first ([turning chat off](models-and-usage.md#turning-chat-off)). Under it, the regular and the fast model, each picked from its provider's own list with a search and prices, how long each thinks, and a button that tries it. A switch sends simple questions to the fast model ([choosing models](models-and-usage.md#choosing-models)).
  - **AI providers.** The providers in use, each with its address, where its key comes from, and Add, Replace, or Remove. One on a host key says "Your host's key" and offers only **Use your own key**. **Add provider** offers the others Dipper comes with, and a custom one by base URL ([providers and keys](models-and-usage.md#providers-and-keys)).
  - **Jev.** TypeSafe's key, with what Jev does with it and what happens without one.
  - **Spending limits.** The month's spend, the workspace's limit, and each person's, and, when a host key is in use, what it cost against the host limit, which can't be edited there ([caps](models-and-usage.md#caps)).
  - **Data connections.** Each connection's key: whether it is set, who entered it, and when, with the same form the chat shows to add or replace it ([the key](connectors.md#the-key)). A source that is on must be turned off before its key can be removed. Entering a key turns nothing on: a developer asks Dipper in chat to do that.
  - Where keys can't be kept, since the stack has no sign-in or no data folder, the page says so once and shows the rest.
- **Usage.** The month's AI model use against its fair-use amount and limit, and any overage. By person, it shows answers, cost, and the limit that holds for them, which an admin edits in the row ([models and usage](models-and-usage.md#caps)).
- **All alerts.** Every person's [alerts](alerts.md#access) with owner, schedule, state, and last run, with Pause and Remove. Results stay with the owner.
- **All tokens.** Every person's API tokens, with Revoke.
- **All apps and devices.** Every person's connected apps and sign-ins, with Disconnect and Sign out.
- **MCP servers.** The outside [MCP servers](mcp-servers.md) the chat can use: add one Dipper knows or any other by its address, change or remove it, and save its shared key or client secret, which nobody can read again. For each server, one setting covers the tools that only read and one covers the rest, and a single tool can have its own ([what may run](mcp-servers.md#what-may-run)). It shows the redirect address to register with a provider. Open to admins and developers.
- **Stack.** The Dipper release and, when the workspace uses Dipper Connectors, the pinned Dipper Connectors version with update status and newer release notes (or unreleased changes for a nightly pin). Open to admins, developers, and Dipper's support account.
