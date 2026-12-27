---
description: Plan and verify invitations, roles, group membership and scopes.
for: managers
commands: [access.list, access.edit, access.person.invite]
---

## Check identity and the intended outcome

Read people, groups, and scopes with `access.list` first. Match an existing person by
their returned email. Ask if a name is ambiguous or missing. For a new person confirm
the exact email and intended role. Don't choose a role for them.

Separate these decisions:

- A role governs what someone can do. Admin is a separate flag. Only admins can
  change an admin or grant or revoke that flag. Don't change yourself or a support account.
- Groups open shared apps and hubs and can be named in data policies. A new group
  starts with only the universally available data.
- Scopes reveal sensitive values inside existing access. A group can confer a scope
  on every member. Check direct and inherited grants before promising a removal worked.

## Make the narrowest authorized change

Inspect the relevant `access.edit` ops with `command.describe`. Show the audience
and effect, especially who gains sensitive data or loses access. Combine related
changes in one ordered list of ops. All succeed together or none do.

- Add a person with person.add before referencing them in group.create or
  group.add_people. Give a new group a lowercase name, purpose and people. For
  existing people use person.change or a membership operation, not a second person.
- For a scope use scope.give or scope.take for the requested people or groups.
  Before scope.create ask what it should protect. It hides nothing until a data
  policy uses it. Never use a scope as an app audience.
- Renaming or removing a group or scope changes references across files. Use a
  separate edit for each rename or removal. Show affected people and dependencies
  before removal. If blocked, explain the dependency; don't weaken a policy to proceed.
- For app sharing, inspect `app.get` and check the full intended audience. In
  `app.set` restricted visibility replaces the group list. Preserve existing groups
  unless removal was requested. If a cube policy blocks sharing, don't broaden it
  silently. Explain which values will remain restricted without a scope.

## Verify before inviting

Reread `access.list` and compare the affected entries with the request. Explain
what changed and what still depends on data access or sharing. Adding someone
allows sign-in; it doesn't send an invitation. Offer `access.person.invite`
separately. Send only when requested. If mail isn't configured, report that
access was saved but no email was sent. Don't add the person again.

If the result has `sharedChats`, the person was removed but Dipper couldn't take
them out of others' shared chats. Say so, and pass on what it says.
