# Command conventions

Add a command when it gives someone a distinct task, permission, effect, or useful unit of work.
A new button or field doesn't need its own command if an existing command can do the same work
with the same rules. For example, `app.edit` handles one draft edit or a series that must apply
together. Preview and publish stay separate: checking the result and making it live are two
different decisions.

Name a command for what it affects and what it does, such as `app.publish`. Use `get` and `list`
for reads. Distinguish changing a display title from changing an identifier that other things
refer to. Keep existing IDs working for scripts. Add a shortcut only when it makes a frequent task
easier, not just to offer another spelling. Before retiring an existing ID, check its callers and
usage; no known callers is not the same as no use.

Define the action once in core. Write a one-sentence summary about the result for browsing. Put
prerequisites, limits, effects, and a useful example in exact help. Put instructions about how the
agent should respond in agent guidance, not in the summary. Use the existing permission fields
rather than describing a second set of access rules in the CLI.

Review which surfaces should offer the action: CLI, web, in-app chat, external MCP, and code runs.
Check whether it reads, changes a draft, takes effect immediately, or acts outside the workspace.
Check that discovery agrees with the permissions the connection has. If you introduce a new
namespace, put it in one task in `packages/cli/src/help.ts` so people can find it from `dipper --help`.

## Find a command from a task

Search Dipper's own docs first if you know the task but not the command. For example:

```sh
dipper docs.search '{"query":"publish a dashboard"}'
dipper docs.get '{"name":"build-an-app"}'
```

`docs.search` returns up to six articles and six matching commands. Omit the query
to list readable articles. `docs.get` returns the same Markdown a person reads
on the site, with related commands listed separately. Developer articles in these
commands require a developer or support account. The command hints respect the
person's role and connection, including a read-only connection. Check setup,
access to the particular item and the command's input before acting.

For agents doing the work, `guide.list` gives task names and summaries and `guide.get`
reads the workflow, for example `dipper guide.get '{"name":"build-a-dashboard"}'`.
A guide covers decisions and checks across commands. `command.describe` gives
one command's current input and may suggest related guides in `guides`.

- **Query revenue.** Start under Query and analyze data. `dipper help discover` shows how to find
  the measure by its name. Pass the measure that comes back to `query.run`; `dipper help query.run`
  shows an example.
- **Review and publish an app draft.** Start under Build and publish apps. Use `app.draft.get` to
  check the draft's problems and get its version. `dipper help app.publish` shows where to pass
  that version, so you don't publish a draft that changed after you reviewed it.
- **Find out why a load is waiting.** Start under Monitor runs and freshness. Use `run.list` to see
  the queue. `dipper help run.get` shows how to read one run using its ID from the list.
