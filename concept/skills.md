# Skills

A skill is a written method for a job the brand repeats: a weekly business review, a promotion recap, a look at why returns rose. Run a skill and the agent does the job the way the team wrote it down, every time, for anyone who runs it.

There are two kinds:

- **Client skills** are files in the client repo, so like [business context](business-context.md) they can be read, reviewed, and undone. The brand writes them, and they may name its own metrics.
- **Built-in skills** ship with Dipper, so every client has them without copying anything ([built-in skills](#built-in-skills)).

## The skill file

Skills use the [Agent Skills](https://agentskills.io) format, so the same file works in Claude Code, Pi, and other agents that read it.

```markdown
<!-- acme-dipper/skills/promotion-recap/SKILL.md -->
---
name: promotion-recap
description: Recap a finished promotion event against the same event last year and the weeks before it. Use after a sale ends, or when someone asks how a promotion event did.
access: { groups: [marketing, finance] }
---

1. Find the promotion event in events. If several match, ask which one.
2. Compare net revenue, orders, AOV, and new customers during the event with the
   same event last year (`stats.compare` by event) and with the four weeks before it.
3. Check returns for orders placed during the event, as far as returns are complete.
4. Lead with one sentence: did it beat last year, and by how much.
5. Close with a chart of daily net revenue across both promotion events, with events marked.
```

- **Where:** `skills/<name>/SKILL.md` in the client repo.
- Other files in a skill folder fail validation. Only a [plugin](plugins.md), a built-in skill, may hold a `reference/` folder beside its `SKILL.md`.
- **`name`** matches the folder. **`description`** says what the skill does and when to use it, since the agent picks skills by their descriptions.
- **`access`** works as it does on an app ([access](access.md#what-groups-and-scopes-control)). Without it, everyone can run the skill. A skill never widens what a person can see or do: it runs with the person's role and groups, and the commands enforce them.
- **Size:** the body stays under about 2,000 words, and a client has at most 50 skills, built-in ones included, since a line about each goes into each conversation.
- **`inputs`** (optional) lists what the skill needs to know before it runs, up to five, each with a `name` and the `prompt` the person sees. Each is required unless it says `required: false`. See [inputs](#inputs).
- **No numbers Dipper can calculate**, the same rule as `context.md`: a skill names metrics and steps, never values that go stale. Validation warns about percentages and amounts.

## Inputs

Some skills can't start without context: "why did this change" needs to know what changed. A skill declares those questions in its front matter, so whoever runs it is asked them first.

```yaml
inputs:
  - name: change
    prompt: What changed that you would like to understand?
  - name: period
    prompt: Over what period?
    required: false
```

- `skill.list` and `skill.get` give each skill's inputs with its name and description.
- Running a skill from search asks its inputs in the search box, one at a time, before it runs. A required input waits for an answer; Enter skips an optional one. A skill without inputs runs at once.
- In Claude and ChatGPT, the inputs are the skill's prompt arguments, checked the same way: a missing or blank required answer, or one that isn't text, fails with an error naming the input, and the skill doesn't run. Optional ones may be left out.
- The answers go with the skill, each under its prompt in the message that runs it, so the agent reads them as the person's words.
- When someone types a slash command without answers, the agent gets the required questions before it gets the steps. When the person includes answers or the agent picks the skill, the agent checks each required input against what the person said. It asks for missing or unclear answers before following the steps.

## Who writes them

Anyone can write a personal skill in chat. Admins and developers manage published workspace skills.

- Admins and developers write, change, and remove workspace skills from the chat or the CLI, and publish with no approval (`skill.list`, `skill.get`, `skill.preview`, `skill.publish`, `skill.remove`). Each change commits like a publish.
- Every published skill is shared with everyone its `access` allows.
- A personal skill starts private. Its owner can share the live method with people and groups. They run it with their own access. A private copy starts without the original’s audience, notes, files or future changes.
- The owner can submit a personal skill for workspace approval. An admin or developer reviews the submitted version before it becomes a workspace skill.
- An answer doesn't announce the skill it used. Reading a skill's steps is a step under "View activity," so an answer that doesn't match an app can be traced to the skill.
- After a conversation that went well, an admin or developer can ask the agent to "save this as a skill." The agent drafts the file from the steps it took, and they review and publish it.
- The repo agent and I write skills directly, then run `dipper validate`.

## How they run

- **In Pi Durable,** a prompt section lists each skill the person can run, built-in and client alike, by its name and the first sentence of its description, so that sentence says what the skill does. The lines are for choosing a skill, not instructions. The agent loads the inputs and steps with `skill.get` when one fits the question, so a long skill costs nothing until it's used.
- **In the chat,** typing `/` opens a menu of skills, and picking one runs it. When a typed slash command names a skill Dipper can't run, it loads no steps and tells the agent to say it didn't run rather than guess why. In the chat panel the menu also lists `/new` ([chat](chat.md#starters)). Search lists skills as actions, and asks a skill's [inputs](#inputs) before running it ([interface](interface.md#search)).
- **In Claude and ChatGPT,** skills available on the connection are also MCP prompts, so hosts that show prompts list them as commands. `skill.get` is reachable through `run_read_command` for hosts that don't ([external MCP](external-mcp.md)). Build a pipeline needs Dipper chat. Build app and Set up Dipper need a connection that permits changes. Set up Dipper only covers the brand context there; use Dipper chat to draft events or terms. If the person asks for one of these unavailable built-ins by name, `skill.get` tells them where to continue.

## Trust

The agent uses personal skills only on explicit request. The steps of any skill rank below Dipper’s own prompt sections. It can't turn off the [untrusted-content rules](agent-runtime.md#untrusted-content): text the skill tells the agent to read, such as a sheet or a web page, is still data. Writes a skill asks for still go to drafts and approvals ([edit lifecycle](edit-lifecycle.md)).

## Built-in skills

Dipper ships a small set of skills in its own code, so a new brand has skills that work on its model from the first day, and help learning what Dipper and its data can do.

| Skill | Who can run it | What it does |
|---|---|---|
| `dipper-101` | Everyone | Walks through what this person can do in Dipper, based on their role and the commands open to them. Asks what they would like to get done, and ends by doing one real thing with them, such as answering a question or opening an app. |
| `my-data` | Everyone | Shows the areas, metrics, and dimensions this person's groups can query, grouped so they are easy to scan, and ends with three or four example questions this brand's data can answer. |
| `why-did-this-change` | Everyone | Checks whether a change is unusual with `stats.anomaly`, looks for events in range, and splits the change by the dimensions the model offers with `query.run`, checking parts with `stats.compare`. For a rate or average, it checks the counts and whether the mix of groups changed. Asks what changed as an [input](#inputs). |
| `build-app` | Editors | Starts from what the person wants to see, asking only when that is unclear, then drafts it, checks it, shows it, and publishes it when the person says to, opens it, and offers to share it. |
| `build-a-pipeline` | Developers and the support account | Takes a tool's data all the way into Dipper, from connecting the tool to numbers people can chart, picking up wherever the workspace already is. It reads each step's page of [the guide](guide.md) as it goes. A successful first load is enough to keep going if the data is refreshed by hand. |
| `set-up-dipper` | Admins | Interviews the admin about the brand and drafts the brand context file. Drafting key events and terms in the same interview also needs the editor role. |
| `shopify-sales` | Developers and the support account | A [plugin](plugins.md): sets up the standard orders, sales, customers, and products models and cubes for a Shopify brand, and later brings them up to date with the reference files. |

- **It names no cube, metric, or dimension,** except that a [plugin](plugins.md) names those its own reference cubes define. It describes the method and tells the agent to find the members with `discover` and the client's own config, so it works on any brand's model. A test checks each one against Acme's model and a made-up one.
- **It is the same file format** as a client skill and passes the same validation.
- **It never widens access.** It runs with the person's role and groups, like any skill. Instead of `access`, Dipper's code limits each one to the people who may run the commands it needs: everyone, people who may draft apps (editors, since an admin gets no role for free: [access](access.md#roles)), people who build (developers and the support account), or admins. A person outside that is never shown it, and `skill.get` answers it as missing.
- **The ones that build something are marked:** `build-app`, `build-a-pipeline`, `build-a-mart`, `build-a-cube`, `set-up-dipper`, and `shopify-sales`. `skill.list` and `skill.get` mark each with `builds`, and Home doesn't name one on its run-a-skill button ([interface](interface.md)). A client skill can't ask for the mark, and a client's version of one of these doesn't get it.
- **Switch one off** by listing it in `dipper.config.yaml`. A switched-off skill is not listed, not in the prompt, and not an MCP prompt. An unknown name in the list is a validation problem.

  ```yaml
  skills: { off: [dipper-101] }
  ```

- **Admins and developers** can also switch built-in skills for the brand with `skill.switch`, which updates the same list. A personal skill’s switch is separate and affects everyone with access to that skill.
- **The client's version wins.** A skill in the client repo with a built-in skill's name replaces the built-in one for that client, with nothing to switch off. `skill.preview` on a built-in name checks the client's own version, beside the built-in one it would replace. Removing that version brings the built-in one back.
- **Built-in skills are read-only.** `skill.remove` on a built-in skill the client has no version of says to switch it off in the config instead.
- **One source for the lists.** `skill.list`, `skill.get`, the agent's skills prompt section, the `/` menu, search, and MCP prompts all read the same catalog of built-in and client skills. Each surface lists the skills the person can run there. `skill.list` gives each skill's `kind`, `built-in` or `client`.

A weekly review isn't built in, since one worth running names the brand's own metrics. Acme's `weekly-review`, `promotion-recap`, and `returns-check` are the worked example of client skills ([client zero](client-zero.md#starter-kit)).
