---
name: create-a-skill
description: Turn a repeatable workflow into a personal or workspace skill. Use when someone asks to save a conversation or method as a skill.
---

A skill captures a repeatable **method**—metrics, commands, and steps—never the
numbers from one run.

## 1. Choose the right kind of skill

Confirm which kind fits before drafting:

1. **Personal skill** (anyone, in Dipper chat): private to its owner until they
   share it with people or groups.
   - `skill.save` adds it or changes it, `skill.share` says who else can run it.
   - Agree on its name, when to use it and its steps before saving. Before changing,
     copying or sharing one, read it with `skill.get` and `saved: true`, and show what
     changes and for whom. To copy one, save its text under another name.
2. **Workspace skill (`skills/<name>/SKILL.md`)**: everyone its `access.groups` allows
   can run it, or everyone if that is left out.
   - Admins and developers write it with `skill.publish`. Publishing their own personal
     skill under its name moves it into the workspace.
   - Anyone else asks an admin or developer to publish it, under a name of its own.

`skill.switch` turns either kind on or off, and `skill.remove` removes it.

A rule for how an app must be changed, such as "keep this dashboard to six cards",
isn't a skill. Put it in that app's instructions, which Dipper reads before it
changes the app: the `app.instructions` op in `app.edit`, or `instructions` in
`app.custom.edit` for a custom app and in `app.set` for a spreadsheet. Anyone who
can edit the app can do this. For every app, an admin or developer sets
`instructions` with `settings.set`.

## 2. Write a clean `SKILL.md`

Both kinds are the same file:

- **Front matter between `---` lines:**
  - `name`: lowercase letters, digits, and single hyphens (matches folder name).
  - `description`: first sentence says what the skill does and when to use it (this
    is how the agent and `/` menu pick it).
  - `access: { groups: [...] }` (optional, workspace skills only): restrict who can run it using declared
    groups from `access.yaml`.
  - `inputs` (optional, up to 5): questions the skill always needs answered before
    starting (`name`, one-line `prompt`, and `required: false` if optional). Put
    mandatory questions in `inputs`, not inside the body.
  - `output` (optional, up to 12 columns): declare a closing table schema (`name`,
    `type: string | number | time | boolean`, `about`, optional `choices` / `optional`)
    when the skill always ends with the same table.
- **Body:** numbered, concrete steps under 2,000 words (ideally much shorter). Name
  metrics and commands, never hardcoded percentages or dollar amounts that go stale.

## 3. Save or publish

- Show the person the complete skill text, then call `skill.save` or
  `skill.publish` in the same turn so Dipper's confirmation card acts as their yes.
- Fix any problem it refuses the file for, and any warning about values that go stale.
- Never claim a skill was saved or published until the command succeeds.
