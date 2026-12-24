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
Check that discovery agrees with the permissions the connection has. Every command states `mcp`, which
decides whether Claude, ChatGPT and other hosts can run it: `"analyst"` for both profiles,
`"developer"` for that one alone, or `false` for neither ([profiles](../concept/external-mcp.md#profiles)). If you introduce a new
namespace, put it in one task in `packages/cli/src/help.ts` so people can find it from `dipper --help`.

## Everything is a command

Dipper is a command line with other surfaces on top, so anything you add works from the CLI first.
`pnpm check:cli`, part of `pnpm check-fast`, fails when it doesn't. Each rule has a name, which is
also its section in `cli-exceptions.json`:

| Rule | It fails when | Do this |
|---|---|---|
| `commands` | The CLI doesn't offer a command | Let `offers` in `packages/core/src/surface.ts` offer it |
| `routes` | The web server answers an address that `packages/server/src/routes.ts` doesn't list, the table lists one the server no longer has, or it names a command there isn't | Make a command do the work. The route only parses, runs it, and replies. List the route with the command's name |
| `browser` | Code in `packages/ui/src/client` calls the network outside `api.ts`, calls a route by its address outside `chat-api.ts`, or names an address the table doesn't have | Run the command through `api.ts` |
| `changes` | The web server, the agent, or the MCP server calls a store or a port that changes something, writes a file, runs a command's own `execute`, or calls a core function that does one of these further down | Move the change into a command and call `runCommand` |
| `drawing` | Only a page can reach a function or constant that `@dipper/core/browser` or `@dipper/contracts` exports | Return what it works out from a command. A page may still use it |
| `settings` | A value in the schema of `dipper.config.yaml`, or one Dipper reads from `client.yaml` itself, isn't one `settings.list` lists | Add it to the settings commands |
| `refusals` | A string in core tells someone to edit a file by hand or to use the web app | Name the command that does it |

A change is any member of a store or a port on `Context` that `scripts/checks/cli/reads.ts` doesn't
list as only reading, so a new store method counts as one until it is listed.

Each exception has a written reason. One that starts with `stays:` has no meaning in a terminal, and
any other starts with the area of work that will remove it. Only the user adds one. `pnpm fix` drops
those the code no longer needs. The check can't see everything: it doesn't know whether a listed
route really runs the command it names, or whether a command the CLI offers works there, so test both.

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
