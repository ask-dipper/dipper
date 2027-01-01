---
name: create-a-skill
description: Turn a repeatable workflow into a personal or workspace skill. Use when someone asks to save a conversation or method as a skill.
---

A skill captures a repeatable **method**—metrics, commands, and steps—never the
numbers from one run.

## 1. Choose the right kind of skill

Confirm which kind fits before drafting:

1. **Personal skill** (anyone, in Dipper chat): private to its owner by default,
   invoked explicitly, and shareable with specific people or groups.
   - Commands: `skill.create`, `skill.inspect` (using `skill:<name>`), `skill.edit`,
     `skill.share`, `skill.switch`, `skill.copy`, `skill.delete`.
   - Always agree on name, when to use it, steps, and audience before saving. Show
     changes and current audience before `skill.edit`, `skill.share`, or `skill.switch`.
2. **Workspace skill file (`skills/<name>/SKILL.md`)**: shared with everyone its
   `access.groups` allows (or everyone if omitted), visible in `/` menus, Search,
   and MCP prompts.
   - Admins and developers preview with `skill.preview` and publish directly with
     `skill.publish` in the same turn (Dipper asks them to Allow).
   - Anyone else asks an admin or developer to publish it.
   - When promoting a personal skill to the workspace, publish it under
     its own skill file name; once published, offer to delete the private copy with
     `skill.delete`.

A rule for how an app must be changed, such as "keep this dashboard to six cards",
isn't a skill. Put it in that app's instructions, which Dipper reads before it
changes the app: the `app.instructions` op in `app.edit`, or `instructions` in
`app.custom.edit` for a custom app and in `app.set` for a spreadsheet. Anyone who
can edit the app can do this. For every app, an admin or developer sets
`instructions` with `settings.set`.

## 2. Write a clean `SKILL.md`

When drafting a workspace skill file:

- **Front matter between `---` lines:**
  - `name`: lowercase letters, digits, and single hyphens (matches folder name).
  - `description`: first sentence says what the skill does and when to use it (this
    is how the agent and `/` menu pick it).
  - `access: { groups: [...] }` (optional): restrict who can run it using declared
    groups from `access.yaml`.
  - `inputs` (optional, up to 5): questions the skill always needs answered before
    starting (`name`, one-line `prompt`, and `required: false` if optional). Put
    mandatory questions in `inputs`, not inside the body.
  - `output` (optional, up to 12 columns): declare a closing table schema (`name`,
    `type: string | number | time | boolean`, `about`, optional `choices` / `optional`)
    when the skill always ends with the same table.
- **Body:** numbered, concrete steps under 2,000 words (ideally much shorter). Name
  metrics and commands, never hardcoded percentages or dollar amounts that go stale.

## 3. Preview and publish

- For workspace skills, always run `skill.preview` first and fix any
  problems or stale-value warnings.
- Show the person the complete drafted skill text, then call `skill.publish`
  in the same turn so Dipper's confirmation card acts as their yes.
- Never claim a skill was saved or published until the command succeeds.
