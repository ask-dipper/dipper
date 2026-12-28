# Dipper Templates

Starting points people pick on Dipper's **New app** page. They live here, outside `dipper/`,
because each is about one kind of business work and Dipper's core isn't.

Each folder is one template, and its name is the template's ID:

- `SKILL.md`: a [skill](../dipper/concept/skills.md). Its front matter is what the gallery shows, and its steps are what Dipper follows in chat to build it.
- `light.webp` and `dark.webp`: its preview with sample data, 1280 by 800 pixels.

```markdown
---
name: template-weekly-review
title: Weekly business review
kind: dashboard
description: What moved this week, and where it came from.
about: A sentence or two on who it's for and what's in it.
---

The steps, in Markdown.
```

`name` is `template-` and the folder's name, so it never takes the name of a workspace's own skill.
`kind` is `dashboard`, `spreadsheet`, `notebook`, `tree` or `custom`.

## Writing the steps

- Say what to ask, what to build, and what to do when the workspace lacks some data.
- Leave out how to build that kind of app. Dipper already has a skill for each.
- Name data in plain words, such as "weekly revenue". Every workspace names its metrics differently.
- Use made-up numbers in the previews, never a client's.

Dipper reads this folder when it starts. After a change, run this from `dipper/`:

```sh
pnpm test packages/core/src/templates/library.test.ts
```
