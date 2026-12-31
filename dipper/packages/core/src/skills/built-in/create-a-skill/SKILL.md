---
name: create-a-skill
description: Turn a repeatable workflow or edit guideline into a personal, workspace, or automatic scoped skill. Use when someone asks to save a conversation or rule as a skill.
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
   - Anyone else can propose a workspace skill file through `inbox.request` with
     `skill.publish` and `{ skill, text }` addressed to a named admin or developer.
   - When promoting a personal skill to the workspace, publish or request it under
     its own skill file name; once published, offer to delete the private copy with
     `skill.delete`.
3. **Scoped automatic edit guidance**: workspace guidance that Dipper automatically
   hands to the agent before editing a specific app or analysis (e.g. "keep this
   dashboard to six cards").
   - An editor who can edit that app or analysis can publish or remove guidance
     scoped solely to that subject's permanent ID (`subject.resolve`) and
     `tasks: [edit]`. Broader scopes require an admin/developer or an `inbox.request`.
   - Set front matter: `type: instruction`, a one-line `title` in plain words (e.g.
     "Small dashboards"), `activation: automatic`, `applies: { subjects: [{ kind, id }], tasks: [edit] }`,
     and a concise `summary` (≤400 characters) carrying the full rule.
     `topics` and `aliases` are optional lists of other words people find it by. Leave
     `type: instruction` off any skill that isn't automatic.

## 2. Write a clean `SKILL.md`

When drafting a workspace or scoped skill file:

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

- For workspace and scoped skills, always run `skill.preview` first and fix any
  problems or stale-value warnings.
- Show the person the complete drafted skill text, then call `skill.publish` (or
  `inbox.request`) in the same turn so Dipper's confirmation card acts as their yes.
- Never claim a skill was saved or published until the command succeeds.
