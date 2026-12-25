# docs

Docs for people who run or use Dipper. The spec lives in `concept/`, not here. The repo's
[AGENTS.md](../AGENTS.md) rules apply here too.

- `guide/` is the guide people read and the agent reads through `docs.search` and `docs.get`
  ([concept/guide.md](../concept/guide.md)). Every page has front matter (`title`, `for:
  everyone` or `developers`, `commands`), then its title and an opening paragraph with no heading.
  After that, use `##` headings that name the page's own tasks, and end with Troubleshooting only
  when there are genuine failures or fixes to offer. A paragraph that starts `**Who can do this:**`
  or `**Warning:**` becomes a callout card on the website (how-to guides include `**Who can do this:**`
  after their opening; overview and triage pages may omit it). A test fails a page that breaks this,
  or that names a command it doesn't list.
- Guide pages are in plain words for someone who has never built a data pipeline, and cover only
  what a person does in Dipper; running Dipper Connectors by hand belongs in Dipper Connectors' docs. Only
  guide pages go in `guide/`: every `.md` there becomes one.
- `command-conventions.md` explains how to name, write, and find commands.
- `cube-conventions.md` and `dagster-conventions.md` say what a Cube model or a Dagster must do
  for Dipper to work with it. Code comments link to their headings, so keep heading names.
- `end-to-end-check.md` explains `pnpm e2e`, and `snowflake-check.md` the separate, opt-in
  `pnpm e2e:snowflake` drill against an approved development Snowflake account. `motherduck-check.md`
  explains `pnpm e2e --motherduck`, which needs a MotherDuck token.
- `eval-experiments.md` explains `pnpm eval:experiment`, which compares agent configurations on
  Acme.
- `publish-safely.md` says how to keep client names and credentials out of this public repo.
- `workbook-engine.md` records the spreadsheet engine decision and how to check the operating plan in the app.
- `release-policy.md` says what a version and a breaking change are, what goes in
  `dipper/changes/`, how to release, and how a client pins and upgrades its Dipper version.
- `new-client.md` is the runbook for setting up and smoke testing a new client. Add what you
  learn from each new client to it.
