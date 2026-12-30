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
   same event last year (from its dates in events) and with the four weeks before it.
3. Check returns for orders placed during the event, as far as returns are complete.
4. Lead with one sentence: did it beat last year, and by how much.
5. Close with a chart of daily net revenue across both promotion events, with events marked.
```

- **Where:** `skills/<name>/SKILL.md` in the client repo.
- Other files in a skill folder fail validation.
- **`name`** matches the folder. **`description`** says what the skill does and when to use it, since the agent picks skills by their descriptions.
- **`access`** works as it does on an app ([access](access.md#what-groups-and-scopes-control)). Without it, everyone can run the skill. A skill never widens what a person can see or do: it runs with the person's role and groups, and the commands enforce them.
- **Size:** the body stays under about 2,000 words, and a client has at most 50 skills, built-in ones included, since a line about each goes into each conversation.
- **`inputs`** (optional) lists what the skill needs to know before it runs, up to five, each with a `name` and the `prompt` the person sees. Each is required unless it says `required: false`. See [inputs](#inputs).
- **`output`** (optional) lists the columns of the table the skill closes with. See [output](#output).
- **No numbers Dipper can calculate**, as for a [note about the company](business-context.md#who-reads-a-document): a skill names metrics and steps, never values that go stale. Validation warns about percentages and amounts.

## Inputs

Some skills can't start without context: a promotion recap needs to know which promotion. A skill declares those questions in its front matter, so Dipper can ask for any required details that are missing.

```yaml
inputs:
  - name: change
    prompt: What changed that you would like to understand?
  - name: period
    prompt: Over what period?
    required: false
```

- `skill.list` and `skill.get` give each skill's inputs with its name and description.
- Search and Home send the same `/name` message as the slash menu. Dipper asks for missing required details in chat before running the skill. Optional details can be included in the reply.
- In Claude and ChatGPT, the inputs are the skill's prompt arguments, checked by Dipper: a missing or blank required answer, or one that isn't text, fails with an error naming the input, and the skill doesn't run. Optional ones may be left out.
- For MCP prompts and routines, the answers go with the skill, each under its prompt in the message that runs it, so the agent reads them as the person's words.
- When someone types a slash command without answers, the agent gets the required questions before it gets the steps. When the person includes answers or the agent picks the skill, the agent checks each required input against what the person said. It asks for missing or unclear answers before following the steps.

## Output

A skill that always closes with the same table can say so, and Dipper checks it.

```yaml
output:
  - { name: product, type: string, about: The product's title }
  - { name: rate, type: number, about: The period's return rate as a fraction }
```

- Up to twelve columns, each `string`, `number`, `time`, or `boolean`, with what it holds. A string column may list its `choices`, and `optional: true` lets a cell be empty.
- The agent works the table out in a script and shows it as the skill's. Dipper refuses it when a column is missing or a value is the wrong kind, naming the row, and draws only the declared columns, in order.
- Dipper checks the columns, not the method. The agent can still leave the table out. In Claude and ChatGPT the agent is told the columns and nothing checks them.
- A personal skill has no output yet.

## Who writes them

Anyone can write a personal skill in chat. Admins and developers manage published workspace skills.

- Admins and developers write, change, and remove workspace skills from the chat or the CLI, and publish with no approval (`skill.list`, `skill.get`, `skill.preview`, `skill.publish`, `skill.remove`). Each change commits like a publish.
- Every published skill is shared with everyone its `access` allows.
- A personal skill starts private. Its owner can share the live method with people and groups. They run it with their own access. A private copy starts without the original’s audience, files or future changes.
- A personal skill reaches the whole workspace the way any skill does: as a file under a name of its own, which someone who may publish it publishes, or allows through an [Inbox request](inbox.md#requests). The personal one stays with its owner, who can delete it.
- An answer doesn't announce the skill it used. Reading a skill's steps is a step under "View activity," so an answer that doesn't match an app can be traced to the skill.
- After a conversation that went well, an admin or developer can ask the agent to "save this as a skill." The agent drafts the file from the steps it took, and they review and publish it.
- The repo agent and I write skills directly, then run `dipper validate`.

## How they run

- **In Pi Durable,** a prompt section lists the skills the person can run: built-in skills by name on one line, and client skills by name with the first sentence of their description (so that sentence says what the skill does). The lines are for choosing a skill, not instructions. The agent loads the inputs and steps with `skill.get` when one fits the question, so a long skill costs nothing until it's used.
- **In the chat,** typing `/` opens a menu of skills, and picking one runs it. When a typed slash command names a skill Dipper can't run, it loads no steps and tells the agent to say it didn't run rather than guess why. In the chat panel the menu also lists `/new` ([chat](chat.md#starters)). [Search](interface.md#search) lists skills as actions that start a new conversation.
- **In Claude and ChatGPT,** skills available on the connection are also MCP prompts, so hosts that show prompts list them as commands. `skill.get` is reachable through `run_read_command` for hosts that don't ([external MCP](external-mcp.md)). Set up Dipper needs a connection that permits changes. Set up Dipper can draft a description there; use Dipper chat to save it as a note or draft events. If the person asks for an unavailable built-in by name, `skill.get` tells them where to continue.

## Trust

The agent uses personal skills only on explicit request. Renaming a metric changes its name in everyone's personal skills, without showing them to the person renaming. A request to publish a skill keeps the words it was sent with. The steps of any skill rank below Dipper’s own prompt sections. It can't turn off the [untrusted-content rules](agent-runtime.md#untrusted-content): text the skill tells the agent to read, such as a sheet or a web page, is still data. Writes a skill asks for still go to drafts and approvals ([edit lifecycle](edit-lifecycle.md)).

## Built-in skills

Dipper ships built-in skills for common onboarding, investigation, and building workflows. Every client has them without copying anything.

| Skill | Who can run it | What it does |
|---|---|---|
| `get-started` | Everyone | Introduces Dipper or shows what data the person can ask about. |
| `investigate-a-change` | Everyone | Aligns periods and explains a change by checking events, contributions, and mix. |
| `verify-a-number` | Everyone | Reconciles conflicting figures or checks a dashboard value. |
| `automate-a-workflow` | Everyone | Sets up a scheduled check (alert), recurring report, one-off follow-up, or no-AI scheduled task. |
| `create-a-skill` | Everyone (developer profile on MCP) | Turns a repeatable workflow or edit guideline into a personal, workspace, or automatic scoped skill. |
| `set-up-dipper` | Admins | Interviews the admin about the brand and drafts an always-included note about the company. It also drafts notes for the words the brand uses. Drafting key events in the same interview needs the editor role. |
| `build-a-dashboard` | Editors | Designs, drafts, and verifies a dashboard, report, or chart app, including filter and segment wiring. |
| `build-a-driver-tree` | Editors | Decomposes a metric into a driver tree, chooses relations, and verifies contributions. |
| `build-a-spreadsheet` | Editors | Builds or restructures a spreadsheet, links live data, and verifies formulas. |
| `build-a-notebook` | Developers & warehouse-scoped editors | Keeps a chat answer as a notebook, builds one, or promotes a step to a metric or saved function. |
| `build-a-function` | Editors (when the sandbox is configured; developer profile on MCP) | Writes a reusable Python function, connects an outside API, or wires safe write-back actions. |
| `build-a-custom-component` | Editors | Writes a dashboard card in React code with the app's data, filters, settings, and downloads. |
| `build-a-custom-app` | Editors (developer profile on MCP) | Designs, builds, tests, and visually reviews a custom React app with Dipper tokens. |
| `rebuild-a-tool` | Editors (developer profile on MCP) | Rebuilds an outside tool or interface in Dipper from screenshots through data gaps and pipelines to a custom app. |
| `build-a-mart` | Developers (when dbt checks are configured) | Designs or changes a dbt transformation, checks the result, and reviews it for publication. |
| `build-a-cube` | Developers | Designs a cube on a warehouse table, view, or built mart, including metrics, dimensions, joins, and access. |
| `build-a-pipeline` | Developers (Dipper chat) | Connects a source or continues a pipeline from loading through modeling to freshness. |
| `debug-a-load` | Developers (when loads are configured; developer profile on MCP) | Diagnoses failed, queued, slow, or stale data loads, audits, and custom pipes. |

- **Each names no cube, metric, or dimension.** It describes the method and tells the agent to find the members with `discover` and the client's own config, so it works on any brand's model. A test checks each one against Acme's model and a made-up one.
- **It is the same file format** as a client skill and passes the same validation.
- **It never widens access.** It runs with the person's role and groups, like any skill. Instead of `access`, Dipper's code limits each one to the people who may run the commands it needs: everyone, people who may draft apps (editors, since an admin gets no role for free: [access](access.md#roles)), people who make analyses (developers and editors with the `warehouse` scope), people who build (developers and the support account), or admins. A person outside that is never shown it, and `skill.get` answers it as missing.
- **Build skills mark `builds`.** `skill.list` and `skill.get` mark `set-up-dipper` and the `build-*` skills with `builds`, so Home doesn't suggest them as everyday report skills. Client skills don't get that mark.
- **Former skill names.** Existing routines and `skills.off` entries using `dipper-101` or `my-data` resolve to `get-started`, `why-did-this-change` resolves to `investigate-a-change` (with its original question), and `build-app` resolves to `build-a-dashboard`.
- **App templates are skills too.** Each one on the [New app page](interface.md) has a skill, such as `template-weekly-review`, that says what to ask and build. `/name` and `skill.get` run it like any other. No list, menu or prompt names them, since they are picked on that page, and they don’t count toward the limit. Notebook templates need the same access as `build-a-notebook`.
- **Switch one off** with `skill.switch`, which lists it in `dipper.config.yaml`. A switched-off skill is not listed, not in the prompt, and not an MCP prompt. An unknown name in the list is a validation problem.

  ```yaml
  skills: { off: [set-up-dipper] }
  ```

- **Admins and developers** can also switch built-in skills for the brand with `skill.switch`, which updates the same list. A personal skill’s switch is separate and affects everyone with access to that skill.
- **The client's version wins.** A skill in the client repo with a built-in skill's name replaces the built-in one for that client, with nothing to switch off. `skill.preview` on a built-in name checks the client's own version, beside the built-in one it would replace. Removing that version brings the built-in one back.
- **Built-in skills are read-only.** `skill.remove` on a built-in skill the client has no version of says to switch it off in the config instead.
- **One source for the lists.** `skill.list`, `skill.get`, the agent's skills prompt section, the `/` menu, search, and MCP prompts all read the same catalog of built-in and client skills. Each surface lists the skills the person can run there. `skill.list` gives each skill's `kind`, `built-in` or `client`.

A weekly review isn't built in, since one worth running names the brand's own metrics. Acme's `weekly-review`, `promotion-recap`, and `returns-check` are the worked example of client skills ([client zero](client-zero.md#starter-kit)).

## Scoped skills

One skill model serves both explicitly invoked workflows (such as `/weekly-review`) and contextual instructions attached to specific subjects and tasks (such as editing a dashboard). Origin (`built-in`, `client`, `personal`), audience (`access.groups`), applicability (`applies: { subjects, tasks }`), activation (`explicit` or `automatic`), and publishing authority stay separate.

- **Direct versus proposed publication.** Publishing authority follows scope: admins and developers can publish or remove any skill directly (`skill.publish`, `skill.remove`) without a second approval. An editor who can edit a specific app or notebook can directly publish or remove guidance scoped solely to that subject's permanent ID and specific tasks, not all apps or the whole workspace. Anyone else, or an editor with a broader scope in mind, asks someone who can publish it through an ordinary [Inbox request](inbox.md#requests) for `skill.publish`. The approver sees the whole file and whether it is new or replaces a skill, and Dipper checks that they may publish it, when it is asked for and again on **Allow**. A new revision is a new request.
- **Activation and subject lifecycle.** Skills default to `activation: explicit`; personal skills are always explicit-only. An automatic skill is also a [context document](business-context.md). It requires `type: instruction` and a `title` alongside its skill name and description. Its optional topics and aliases help people find it without changing when it runs. Setting `activation: automatic` lets `skill.resolve` match the skill at task time when the caller has current access to every scoped subject and the task matches. Removing a subject stops its scoped guidance immediately; recreating an object under the same name gets a fresh permanent ID and never inherits old skills.
- **Before an edit.** Dipper looks up the guidance itself, so following it never rests on the agent remembering to. The first time a conversation would change or make an app, spreadsheet or custom app, Dipper holds the change back and gives the agent the automatic skills for the task `edit`, the only task there is. The agent then makes the change with them in mind. The same guidance comes once in a conversation, and again when someone edits it or a compaction has summarized it away. A script's changes go to drafts, so its guidance comes with its result.
- **Prompt limits.** At task time, Dipper loads each matched automatic skill's short exact approved `summary` (or opening paragraph), leaving full steps on demand via `skill.get`. `skill.preview` and `skill.publish` warn if combined automatic instructions for overlapping subjects exceed 600 words. If matched instructions exceed the runtime budget, `skill.resolve` pauses the affected step (`status: "paused"`) instead of dropping or paraphrasing instructions.
- **Conflict handling.** When both a workspace-scoped automatic skill and a subject-scoped automatic skill match the same task, `skill.resolve` surfaces the conflict (`status: "conflict"`) so the person can choose one for that task only, or pauses (`status: "paused"`) when running unattended. In an unattended routine such an edit isn't made, and the report says so. A lasting exception requires authority over the broader scope. No instruction or choice ever bypasses permissions or enforced policy.
