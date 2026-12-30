# Access

Roles decide what a person can do. Groups decide which apps a person can open, and so which hubs. Scopes decide which sensitive values they see inside what they can open. All three are checked in the [command layer](commands.md) and in Cube, so the UI, CLI, chat, and external MCP all get the same rules.

## Roles

- **Viewer:** sees apps and hubs, asks questions, and changes the view.
- **Editor:** everything a viewer can do, plus drafting and publishing apps, and saving hubs.
- **Developer:** everything an editor can do, plus building the data. Developers are the only role that does: sources and pipes, loads and their schedules, the client's dbt models, and the Cube model with its cubes, metrics, dimensions, joins, and the access policies that decide which groups see which Cube members ([metrics](metrics.md#who-changes-what), [data stack](data-stack.md), [connectors](connectors.md)). Developers can't edit Dipper itself or infrastructure.
- **Admin** is a flag on a person, not a role, so a person can be an admin with any role. An admin manages who uses Dipper and what they see: people, groups and who is in them, scopes and who holds them, who may see an app or a hub, which groups see a cube ([metrics](metrics.md#changing-who-sees-a-cube)), and the workspace's settings, which include its [AI models, their keys, and spending limits](models-and-usage.md#providers-and-keys). Being an admin builds nothing: sources, pipes, loads, dbt models, cubes, and metrics take the developer role, so an admin who builds is a developer too. The keys sources sign in with are the exception: an admin sees which are set, enters them, and removes them ([connectors](connectors.md#the-key)), as they do the workspace's other keys.
- **The Data page**, which browses the rows of the cubes a person's groups can query, takes an admin, a developer, or the `warehouse` scope ([interface](interface.md#data-page)). Only a developer changes a cube's icon there.
- **Starting a load**, switching its schedule, and canceling a run take a developer ([data stack](data-stack.md#loading)). Anyone can see the loads and how each last went.

I'm not a role. I host Dipper and own dbt, connectors, the templates, and each stack, and I work in client repos directly. When I sign in to a brand's Dipper for support, I use a support account. `support: true` marks it in `access.yaml`, next to its role and groups. The flag says whose account it is and allows three things more. One is filing feedback about Dipper in chat with `feedback.file`, which developers and admins can also do ([chat](chat.md#feedback)). Another is adding [metrics](metrics.md#adding-a-metric), [segments](metrics.md#adding-a-segment), and [cubes](metrics.md#adding-a-cube) to the Cube model, whatever the account's role, with joins to follow when Dipper learns to add them. The last is seeing where in Dipper's source a command broke ([logs](measurement.md#errors-logs-and-traces)). The flag never widens what the account sees: its groups still decide that. A support account is never an admin, and `access.yaml` is refused if it marks one as both.

The command layer checks roles with plain code, with no permissions library.

## People, groups, and scopes

People, groups, and scopes live in `access.yaml` in the client repo, so the history of who could see what is in git. Only people listed here can sign in. It also gives each [routine the workspace owns](routines.md#a-routine-the-workspace-owns) its role, groups and scopes, under `routines`. Dipper writes those entries as a routine is handed over, changed or removed.

```yaml
# acme-dipper/access.yaml
people:
  - { email: maya@acme.com, role: editor, admin: true, groups: [finance], scopes: [pii] }
  - { email: sam@acme.com, role: viewer, groups: [marketing] }
  - { email: priya@acme.com, role: editor, groups: [marketing], scopes: [profitability] }
  - { email: li@acme.com, role: developer, groups: [finance] }
groups:
  finance: { about: "Margins, COGS, and the planner", scopes: [profitability] }
  marketing: Ad spend and email
scopes:
  profitability: COGS and contribution margin
```

- **A group** is a set of people an app is shared with. Being in one of its groups is all it takes to open it. Everyone is also in the `everyone` group, which needs no listing.
- **A scope** is a kind of sensitive data. It decides which values a person sees inside what they can open, and it never opens an app. So an app can't be shared with a scope.
- **A person holds a scope** directly, under their `scopes`, or through a group that carries it, under the group's `scopes`. Above, Li holds `profitability` through `finance`, and Priya holds it directly without being in `finance`.
- **Opening takes one thing.** A missing scope never stops an app from opening. It only shows the values the scope protects as `[hidden]`, or the component that needs them as "Restricted", and the rest of the app draws as usual.
- `pii` and `warehouse` are built-in scopes.
  - `pii` shows customer names and emails unmasked everywhere the person uses Dipper, including through the agent and the external MCP ([privacy](privacy-and-retention.md#what-reaches-an-ai-model)).
  - `warehouse` lets someone who isn't a developer read the warehouse's own tables ([below](#warehouse-access)).
- `dipper` is Dipper's own group in Cube, for tables only Dipper reads, such as [coverage](data-stack.md#freshness). `access.yaml` can't declare it, so no person has it.
- A name is a group or a scope, never both. `pii` and `warehouse` are listed only as scopes: `access.yaml` is refused where they are among a person's groups or the declared groups, as files wrote them before scopes, with a message saying where they go.
- Cube gets one list for a person, their groups and their scopes together, so a cube's access policy names a scope the way it names a group.


## Stable references

A name tells Dipper where to look today. A link to a subject keeps its kind and permanent ID within this workspace. `subject.resolve` takes a kind and either a current name to get a reference, or an ID to follow one. Each owner checks today's access, even for a historical link. The result gives the current name and says whether the owner offers published versions through `app.history` or only the current definition. It can also report a notebook revision or an archive. A hidden, missing, uninitialized or ambiguous target has no accessible reference.

- **Apps and notebooks:** the slug is the folder name. The published folder holds its ID in `subject.id`. A title change or an archive and restore keeps the ID. A copy, first publication or replacement gets a new one. Access follows the published app. [Version history](edit-lifecycle.md#history-and-restore) has its own limits.
- **Cube members:** use the full name, such as `orders.count`. Measures, dimensions and segments defined in cube YAML keep `meta.subject_id`. The live policy and Cube must both allow the member. A rename with `model.rename` keeps this ID. `cube.edit` can't tell a new name from a replacement, so there a new name gets a new ID, and an ID moved from one member to another gives both new ones. Any other edit to a member that keeps its name and its kind keeps the ID, even one that leaves it out. A metric, dimension or segment moved to another of those lists is a different kind of member and gets a new ID. The draft, its preview and the publish warn when existing links will stop opening. Updating the old names in drafts, alerts, routines, skills and Home is a separate step. If that step stops, a stale name cannot establish identity.
- **Sources:** the subject is one installed source, such as `klaviyo`, `bigquery.vendor` or `pipe.helpdesk`. A connector family, schedule and individual load run aren't interchangeable. The installation key in `client.yaml` carries a YAML anchor beginning with `dipper_source_`, so the connector receives the same settings. Preset installations need the developer role and a known contract. Published pipes follow the access to build pipes.
- **Workspace, people and groups:** `access.yaml` keeps `workspaceId`, each person's `id` and each named group's `id`. The workspace name is `workspace`. The built-in `everyone` group uses the workspace ID with kind `group`. A person can look up their own account and groups they belong to. Admins can look up other people and groups. Support accounts aren't person subjects. Reassigning an email address or recreating a group doesn't transfer the old references.

Reading never creates an ID. For an existing workspace an admin runs `subject.initialize` on a clean repo. It assigns missing IDs to supported definitions in one change and can be run again. It doesn't infer links to older activity. An ID that is damaged, such as one with Git conflict markers or two IDs in it, isn't missing: the command refuses and changes nothing, since a new ID would end links that a repair could bring back. It names each file the admin may already see and counts the rest, for a developer to find with `workspace.validate`. An unsupported definition or unavailable connector contract can leave a subject unresolved.

When editing in Git, move the ID **with** the definition for a rename. For a copy or replacement, leave the ID out and initialize the new definition. A tool that strips metadata, a sidecar or a YAML anchor breaks that link. If two definitions claim the same ID, neither resolves, even if the reader sees only one. Resolve the conflict in the definitions before using the link again. A damaged ID closes only its own subject, and Dipper never falls back to the name. A cube file Dipper can't read, such as one with Git conflict markers, closes only the members it defines and any other member whose ID it also holds, as long as Cube still answers for the rest. `workspace.validate` and `dipper validate` warn about each damaged or repeated ID and name every file involved. A cube file that isn't valid YAML fails them, since Cube can't run it either. One that uses Jinja, or a shape Dipper doesn't know, only gets a warning, since Cube may. Developers and Dipper's support account can run `workspace.validate`, and `dipper validate` works for whoever is on the machine that holds the repo. Reusing an old ID by hand asserts continuity; Dipper can't distinguish that from a deliberate restore, such as undoing a removal in Git. Undoing a person's removal there also gives back their role and groups. Git's history records it, and Dipper's audit doesn't.

## Warehouse access

Some people work with data directly and don't build it. The `warehouse` scope is for them. An editor who holds it is a power analyst: they read any table, make notebooks, and draft metrics for a developer to publish. They can't change a source, a dbt model, or a cube.

- **What it opens.** Queries of the warehouse ([data stack](data-stack.md#querying-the-warehouse)), the Data page's Models, Staging, Raw tables, and Lineage ([interface](interface.md#data-page)), and, with the editor role, [notebooks](notebooks.md) and [a metric's draft](metrics.md#adding-a-metric). It opens nothing that changes the data or a published number. Someone's role still decides everything else, so a viewer who holds it queries in chat and makes nothing.
- **Developers have all of this without it,** since they can already write a dbt model that reads any table.
- **It shows everything Cube's login can read,** customer details and numbers a cube's access policy hides included. A policy and a personal-data flag cover metrics and dimensions, never a table. It is all or nothing: no limit to some tables, columns, or rows.
- **No warehouse can tell people apart here.** Every query runs as Cube's one read-only login, so a rule in the warehouse itself, such as a Snowflake masking policy, treats everyone the same. A table nobody should read is one that login can't read.
- **Where.** The app, the chat, and the CLI. The analyst profile of [external MCP](external-mcp.md#profiles) doesn't offer these commands, and only developers get the other one.

## Changing people and groups

Admins and developers change `access.yaml` from Dipper, in the chat and the CLI, with `access.edit`. It takes a list of ops, the way `app.edit` does, applies them in order, and commits them together, so all of them happen or none does. Each commit is as the person, like a publish, so the history of who could see what stays in git. It takes effect on the next request with no restart: Dipper reads `access.yaml` on every request, and Cube gets the person's groups with every query. Dipper reads a file that uses YAML anchors, aliases or merge keys (`&`, `*` or `<<:`), but refuses to change it, since a list two people share would change for both.

- **Approvals.** A signed-in person can request exact actions from one eligible colleague through [Inbox](inbox.md#requests). Support accounts cannot use this path.
- **Reading.** `access.list` gives every person with their role, admin flag, groups, the scopes they hold directly, and the scopes that come with their groups. It gives every group with what it is for, who is in it, and the scopes it carries, and every scope with who holds it directly and which groups carry it. `everyone` is left out, since it holds every person.
- **Groups.** The `group.create` op adds a group with what it is for and, optionally, its first people. A group's name is lowercase letters, digits, and underscores, starting with a letter, such as `brand`. `everyone`, `pii`, `warehouse`, `dipper`, and every scope's name are taken. `group.describe` changes what a group is for. Renaming and removing a group change every file that names it ([below](#renaming-and-removing-a-group)).
- **Invites.** Listing a person is what lets them sign in, so an invite is only the email that tells them. `access.person.invite` sends a listed person one email that names who invited them and links to the sign-in page with their address filled in. The link signs nobody in, so a forwarded invite lets nobody in, and the invite never expires: removing the person is what cancels it. One invite an hour goes to each person. Where the stack sends no email the command is refused, and says the person needs telling. `access.list` says who has never signed in.
- **Who is in a group.** `group.add_people` and `group.remove_people` put people in a group and take them out. Nobody is put in `everyone` or taken out of it. A scope is refused here, with the op that gives it.
- **Scopes.** `scope.create` adds a scope with what it lets people see and, optionally, the people who hold it and the groups that carry it. Its name follows a group's rules. `scope.describe` changes what a scope is for, `pii` and `warehouse` included. `scope.give` and `scope.take` give a scope to people, to groups, or both, and take it away. Giving `pii` shows customer names and emails, and giving `warehouse` shows every warehouse table, so the question before each says so. A person who holds a scope through a group keeps it until the group stops carrying it or they leave the group. Renaming and removing a scope change every file that names it ([below](#renaming-and-removing-a-scope)).
- **People.** `person.add` lists a new person with a role and, optionally, groups, scopes, and the admin flag, so they can sign in. `person.change` changes a person's role, their admin flag, or both. `person.remove` takes a person off, so they can't sign in, every browser, CLI, app, and token of theirs stops working at once, wherever the change was made, and Dipper forgets their sign-ins to [MCP servers](mcp-servers.md#sign-ins-and-keys). Apps and hubs they own keep them as owner until an admin picks another. The next person with the address starts fresh. Their app preferences, wording level, own spending limit and place among an MCP server's [users](mcp-servers.md#who-may-use-one) are cleared. Their long-running work, personal skills, unpublished apps and drafts are kept under a former name, such as `sam@acme.com (former, 2026-11-18 14:00:00.000)`. Coworkers can still use a skill that was shared with them, and admins can open the apps. What the person spent still counts for the workspace.
- **Who may change what.**
  - Only an admin makes someone an admin or takes it away, and only an admin changes or removes an admin.
  - Nobody changes their own role or admin flag, or removes themselves. So nobody locks themselves out, and a workspace with an admin always keeps one.
  - Dipper never adds, changes, or removes a support account, or changes its groups: they are mine, and I change them in the client repo.
- **A new group sees only what `everyone` sees in Cube** until a cube's access policy names it ([metrics](metrics.md#changing-the-model)). A new scope hides nothing until one does.
- **Restricting an app to a group** is its visibility, set with `app.set` ([below](#what-groups-and-scopes-control)). So "add a group for Brand with these people, and restrict Weekly sales to it" is two changes, `access.edit` with `group.create` and then `app.set`. The in-app agent asks before each, as "Add the group brand?" and then "Change who can see Weekly sales?", and each commits on its own.
- **Where.** The chat and the CLI, and an MCP connection on the developer profile ([external MCP](external-mcp.md#profiles)). Not the analyst profile: Claude and ChatGPT don't change who can use Dipper or what anyone sees.

### Renaming and removing a group

For both groups and scopes, change any [document audiences](business-context.md#who-reads-a-document) or automatic inclusion rules naming them first. Dipper refuses a rename or removal while a current note or event still uses the name in either field. A name on an earlier revision can't be assigned again, even to a different kind of holder. This prevents a new team from inheriting old text. Never reuse those names by hand in Git: a hand edit bypasses the check.

A group's name is in more files than `access.yaml`, so renaming or removing one changes each file that names it, in one commit as the person, and its op goes in an `access.edit` of its own: `access.yaml` and its people, apps, `events.yaml`, skills, `mcp.yaml`, and the access policies of the Cube model's cubes and views. A change made this way never leaves a file that names a group `access.yaml` doesn't declare. Built-in groups can't be renamed or removed.

- **`group.rename`** swaps each name in place, so every other character of each file stays, comments included. The new name must be free.
- **`group.remove`** takes the group out of every list that names it and drops each cube's access policy line for it. An app left with no group shows only to its owner and admins, as a new one does. An MCP server only for the group goes back to developers and admins. People who saw something only through the group no longer see it.
- **A removal that would open or close something by accident is refused.** An event or a skill only for the group, which would be left with no group, and a cube or view whose only access policy line is the group's, since a cube with no access policy is open to everyone. A policy line that names the group among others is refused too, so I change it by hand. The refusal says which file to change first.
- **Drafts** keep the old name until they are published, when the usual check refuses a group `access.yaml` lacks. If a published custom app's files are deleted by hand in Git while its draft is open, only its owner and admins can still open the draft and its records.
- **Connections, personal skills and events** are kept outside the client repo, so they change just before or after the commit. If a step fails, a name nobody is in may stay behind. Creating a group clears its name first. A personal skill shared only with a removed group goes back to its owner alone. A connection goes back to developers and admins.

### Renaming and removing a scope

A scope is named in `access.yaml`, under people's and groups' `scopes` and in its own entry, and in the access policies of the Cube model's cubes and views. An older app, event, or skill can list one among its groups too. Renaming or removing a scope changes each file that names it, in one commit as the person, on its own as a group's does. `pii` and `warehouse` can't be renamed or removed.

- **`scope.rename`** swaps each name in place, as a group's rename does. The new name must be free: no group or scope has it, and it isn't `everyone` or `dipper`.
- **`scope.remove`** takes the scope out of `access.yaml`, so nobody holds it, and out of any list an older file names it in. It is refused while a cube's or a view's access policy names the scope, since dropping that line could show or hide values by accident. The refusal says which file to change first.

## What groups and scopes control

- **Columns.** Cube's access policies decide which measures and dimensions each group or scope can query. Dipper passes a person's groups and scopes to Cube in the security context, as one list, and Cube's `contextToGroups` reads them. A Cube member a person can't see is refused by Cube, not just hidden in the UI.

  ```yaml
  # model/cubes/orders.yml (excerpt)
  access_policy:
    - group: everyone
      member_level: { excludes: [cogs, contribution_margin] }
    - group: finance
      member_level: { includes: "*" }
  ```

  When a person is in several groups, Cube grants every Cube member that any of their groups allows. Cube views skip the member rules of the cubes they include, so each view needs its own policy.

- **Apps.** Each app has a visibility, set by editors from its settings menu. A hub has none: it shows to anyone who can open one of its apps ([hubs](apps.md#hubs)).
  - **Restricted** (the default): only the groups it names, plus admins. It names groups only: `app.set` refuses a scope, and a scope a person holds never opens an app, even where an old file names one. A new app names no groups, so only its owner, the person who created it ([apps](apps.md#app-file)), and admins see it until it's shared. The owner keeps access after it's shared.
  - **Workspace:** everyone who can sign in. This is for apps with nothing sensitive in them.

  ```yaml
  # apps/planner/app.yaml (excerpt)
  access: { visibility: restricted, groups: [finance] }

  # apps/daily-pulse/app.yaml (excerpt)
  access: { visibility: workspace }
  ```

  A hub hides tabs for apps the person can't see. A component whose dataset uses a Cube member the person can't query shows "Restricted" instead of failing the whole app.

Policies are written by developers in the Cube model and by editors in app files. Dipper writes a cube's policy itself when a metric or a cube is added from it ([metrics](metrics.md#adding-a-cube)). [Cube conventions](../docs/cube-conventions.md#access) says what a Cube model and its configuration must provide. `dipper validate` rejects an app whose `access` is wider than what its datasets allow, so an app can't be shared with a group that would see "Restricted" boxes whatever scopes its people hold. A Workspace app may use only Cube members the `everyone` group can query, or ones a scope shows. A Cube member that only a scope shows never stops sharing: the app is shared, the people who lack the scope see "Restricted" in its place, and `app.set` says so.

## Where people use Dipper

- **The agent** always acts as the person who asked, with that person's groups and scopes. So the agent sees customer names and emails only for people with the `pii` scope. In a [shared chat](chat.md#shared-chats) that is the sender of each message, and everyone in the chat reads the answer.
- **External MCP** signs in as the person, so Claude and ChatGPT get that person's groups and scopes.
- **API tokens** act as the person who created them, with their groups and scopes, and only read: a leaked long-lived token can't change anything, so writes go through a sign-in, from an app, where the host confirms the change ([external MCP](external-mcp.md)), or from the CLI. Removing a person revokes their tokens.
- **Outside MCP servers** are added by developers and admins, who also set the limits on what their tools may do for everyone. Each person can tighten those limits for themselves, and signs in to a server as themselves. Everyone can use every server, until a developer or an admin [keeps one to some people and groups](mcp-servers.md#who-may-use-one).
- **Row-level rules**, such as one region's rows only, are not in v1. Cube supports them through the same access policies.

### Sign-ins and connected apps

Everything a person can be signed in with is a command, so the CLI, the app, and an agent on the person's machine do the same things:

- **`whoami`** says who the caller is: email, name, role, admin and support flags, groups, scopes, the admins who can change them, how the caller is connected, and whether that connection may write. It works everywhere, and the page reads it too.
- **`person.name.set`** changes the caller's own name, never anyone else's. **`person.fluency.set`** sets [how technical Dipper's words are](chat.md#how-technical-it-talks) with them.
- **`session.list`** and **`session.revoke`** show and end sign-ins, in a browser or the CLI, with the device, when it signed in, and when it was last used. It never shows a session's token.
- **`connected_app.list`** and **`connected_app.revoke`** show and end the apps a person lets act as them, such as Claude, with the app's name and website, what it may do, and when it last renewed its access. Disconnecting ends the app's approval, its refresh tokens, and its live access tokens at once, so it has to ask again. One app is one connection for each person, however many times they added it.
- **`token.*`** makes, lists, and revokes API tokens.

The [action log](measurement.md#access-grants) records apps, CLI sign-ins and tokens as they are given and ended, and a browser's sign-in when someone ends it with `session.revoke`. It doesn't record ordinary browser sign-ins or sign-outs.

Each person sees and ends their own, and an admin sees and ends everyone's. These need a sign-in that may write, in the web app or the CLI: an API token, a connected app, the agent, and the person picker are refused, so nothing can mint itself a longer life. A CLI run on the server's own machine with no web server beside it has no sign-ins to read, and says so.

`access.edit` ends the sign-ins, tokens, and connected apps of everyone it adds or takes off, wherever it runs: the app, the chat, the CLI, or an MCP connection. Where it can't reach them, its result says so. They are refused anyway from the next request, since each one checks `access.yaml`, but listing the same email again before they end would bring them back.
