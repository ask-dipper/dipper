// What the agent's steps read as in the chat: plain words for each command it ran, since a
// command's name means nothing to most people. A command with no words here shows by its name,
// so nothing the agent did is hidden.
import type { McpToolUsed } from "@dipper/agent/browser";

/** What a line needs of a step: the command it ran, and whether it worked. */
interface Ran {
  readonly tool: string;
  /** The MCP server's tool it called, by the server's ID and the tool's own name. */
  readonly mcp?: McpToolUsed | undefined;
  readonly ok: boolean | undefined;
}

/** What a command did, and what it is doing while it runs. */
type Words = readonly [done: string, doing: string];

const DRAFT: Words = ["Changed an app's draft", "Changing an app's draft"];
const READ_APP: Words = ["Read an app", "Reading an app"];
const COMMANDS: Words = ["Checked which commands it can use", "Checking which commands it can use"];

const WORDS: Readonly<Record<string, Words>> = {
  discover: ["Looked for matching metrics and apps", "Looking for matching metrics and apps"],
  set_thinking: ["Adjusted thinking depth", "Adjusting thinking depth"],
  "app.remove": ["Deleted an app", "Deleting an app"],
  "skill.copy": ["Copied a skill privately", "Copying a skill privately"],
  "skill.create": ["Created a private skill", "Creating a private skill"],
  "skill.delete": ["Removed a personal skill", "Removing a personal skill"],
  "skill.edit": ["Edited a skill", "Editing a skill"],
  "skill.inspect": ["Checked how a skill works", "Checking how a skill works"],
  "skill.request": ["Requested workspace approval", "Requesting workspace approval"],
  "skill.review": ["Recorded a skill review", "Recording a skill review"],
  "skill.share": ["Changed who can use a skill", "Changing who can use a skill"],
  "skill.switch": ["Changed whether a skill is enabled", "Changing whether a skill is enabled"],
  "skill.withdraw": ["Withdrew a skill from review", "Withdrawing a skill from review"],
  "query.run": ["Queried the data", "Querying the data"],
  "answer.show": ["Showed the answer", "Showing the answer"],
  "answer.chart": ["Showed the result", "Showing the result"],
  "answer.from_app": ["Showed the answer from an app", "Showing the answer from an app"],
  "dataset.run": ["Read an app's data", "Reading an app's data"],
  "input.options": ["Read a filter's choices", "Reading a filter's choices"],
  "ai.ask": ["Filled in columns with AI", "Filling in columns with AI"],
  "function.run": ["Ran a function", "Running a function"],
  "function.list": ["Read the functions", "Reading the functions"],
  "connection.list": ["Read the outside APIs", "Reading the outside APIs"],
  "connection.key.form": ["Showed a key form", "Showing a key form"],
  "connection.request": ["Looked in an outside tool", "Looking in an outside tool"],
  "function.apply": ["Made changes in another tool", "Making changes in another tool"],
  "connection.share": ["Changed who may use an outside API", "Changing who may use an outside API"],
  "connection.changes": ["Read what changed in other tools", "Reading what changed in other tools"],
  "function.get": ["Read a function", "Reading a function"],
  "function.draft": ["Drafted a function", "Drafting a function"],
  "function.remove": ["Removed a function", "Removing a function"],
  "code.run": ["Ran a script", "Running a script"],
  "theme.get": ["Read the chart colors", "Reading the chart colors"],
  "theme.palette.set": ["Changed the chart colors", "Changing the chart colors"],
  "settings.list": ["Read the workspace settings", "Reading the workspace settings"],
  "settings.get": ["Read a workspace setting", "Reading a workspace setting"],
  "settings.set": ["Changed workspace settings", "Changing workspace settings"],
  "theme.series.set": ["Saved a shared chart color", "Saving a shared chart color"],
  "app.draft.undo": ["Undid an app draft change", "Undoing an app draft change"],
  "app.list": ["Listed the apps", "Listing the apps"],
  "app.get": READ_APP,
  "app.filters": ["Read dashboard filters", "Reading dashboard filters"],
  "app.check": ["Checked what an app shows", "Checking what an app shows"],
  "app.recent": ["Read your recent apps", "Reading your recent apps"],
  "pin.list": ["Read your pinned apps", "Reading your pinned apps"],
  "pin.add": ["Pinned an app or a hub", "Pinning an app or a hub"],
  "pin.remove": ["Unpinned an app or a hub", "Unpinning an app or a hub"],
  "home.layout.get": ["Read your Home layout", "Reading your Home layout"],
  "home.layout.edit": ["Updated your Home layout", "Updating your Home layout"],
  "home.starter.set": ["Set the team’s starting Home", "Setting the team’s starting Home"],
  "home.widget.list": ["Listed available Home widgets", "Listing available Home widgets"],
  "home.attention.list": ["Checked what needs you", "Checking what needs you"],
  "home.metric.list": ["Read your Home metrics", "Reading your Home metrics"],
  "home.mirror.refresh": ["Refreshed the numbers on Home", "Refreshing the numbers on Home"],
  "home.set": ["Changed your Home", "Changing your Home"],
  "home.steps.get": ["Read your next steps", "Reading your next steps"],
  "app.draft.get": ["Read an app's draft", "Reading an app's draft"],
  "app.history": ["Read an app's history", "Reading an app's history"],
  "app.copy": ["Copied an app into a draft", "Copying an app"],
  "app.create": ["Started a new app", "Starting a new app"],
  "app.custom.create": ["Started a custom app draft", "Starting a custom app draft"],
  "app.custom.edit": DRAFT,
  "app.custom.get": ["Read a custom app's files", "Reading a custom app's files"],
  "app.custom.check": ["Checked a custom app", "Checking a custom app"],
  "app.custom.interact": ["Tried a custom app", "Trying a custom app"],
  "app.custom.test": ["Ran a custom app's checks", "Running a custom app's checks"],
  "app.component.get": ["Read a component's code", "Reading a component's code"],
  "app.component.list": ["Read the shared components", "Reading the shared components"],
  "app.component.shared": ["Read a shared component", "Reading a shared component"],
  "app.component.share": ["Drafted a shared component", "Drafting a shared component"],
  "app.component.unshare": ["Removed a shared component", "Removing a shared component"],
  "app.table.find": ["Looked up app records", "Looking up app records"],
  "app.workbook.create": ["Created a spreadsheet", "Creating a spreadsheet"],
  "app.workbook.preview": ["Previewed warehouse data", "Previewing warehouse data"],
  "app.workbook.read": ["Read spreadsheet cells", "Reading spreadsheet cells"],
  "app.workbook.refresh": ["Checked warehouse refresh", "Refreshing warehouse data"],
  "app.workbook.edit": ["Saved spreadsheet changes", "Saving spreadsheet changes"],
  "app.edit": DRAFT,
  "app.publish": ["Published an app", "Publishing an app"],
  "app.discard": ["Discarded an app's draft", "Discarding an app's draft"],
  "app.restore_version": [
    "Put an earlier version into an app's draft",
    "Putting an earlier version into an app's draft",
  ],
  "app.set": ["Changed an app's settings", "Changing an app's settings"],
  "app.folder.rename": ["Renamed a folder", "Renaming a folder"],
  "hub.list": ["Listed the hubs", "Listing the hubs"],
  "hub.get": ["Read a hub", "Reading a hub"],
  "hub.save": ["Saved a hub", "Saving a hub"],
  "hub.remove": ["Removed a hub", "Removing a hub"],
  "hub.history": ["Read a hub’s history", "Reading a hub’s history"],
  "hub.restore": ["Restored a hub", "Restoring a hub"],
  "cube.organize": ["Organized the cubes", "Organizing the cubes"],
  "cube.list": ["Listed the cubes", "Listing the cubes"],
  "metric.list": ["Listed the metrics", "Listing the metrics"],
  "draft.get": ["Read a draft", "Reading a draft"],
  "draft.list": ["Read the drafts", "Reading the drafts"],
  "draft.check": ["Started a check of a draft", "Starting a check of a draft"],
  "draft.check.get": ["Read a draft's check", "Reading a draft's check"],
  "draft.preview": ["Previewed a draft", "Previewing a draft"],
  "draft.publish": ["Published a draft", "Publishing a draft"],
  "draft.discard": ["Discarded a draft", "Discarding a draft"],
  "metric.draft": ["Saved a metric's draft", "Saving a metric's draft"],
  "segment.draft": ["Saved a segment's draft", "Saving a segment's draft"],
  "dimension.draft": ["Saved a dimension's draft", "Saving a dimension's draft"],
  "mart.list": ["Listed the dbt marts", "Listing the dbt marts"],
  "mart.get": ["Read a dbt mart", "Reading a dbt mart"],
  "mart.rows": ["Read a dbt model's rows", "Reading a dbt model's rows"],
  "mart.sql": ["Read a dbt model's SQL", "Reading a dbt model's SQL"],
  "lineage.get": ["Checked the data lineage", "Checking the data lineage"],
  "cube.change": ["Changed a cube", "Changing a cube"],
  "cube.get": ["Read a cube's file", "Reading a cube's file"],
  "cube.edit": ["Saved a draft of a cube's file", "Saving a draft of a cube's file"],
  "cube.review": ["Saved a review of a cube's columns", "Saving a review of a cube's columns"],
  "cube.remove": ["Removed a cube", "Removing a cube"],
  "model.rename": ["Changed a name in queries", "Changing a name in queries"],
  "cube.join.preview": ["Checked a join between cubes", "Checking a join between cubes"],
  "cube.join.add": ["Joined two cubes", "Joining two cubes"],
  "cube.join.remove": ["Removed a join between cubes", "Removing a join between cubes"],
  "cube.access.draft": ["Saved a draft of who sees a cube", "Saving a draft of who sees a cube"],
  "cube.draft": ["Saved a cube's draft", "Saving a cube's draft"],
  "draft.query": ["Queried open drafts", "Querying open drafts"],
  "cube.view.draft": ["Saved a Cube view's draft", "Saving a Cube view's draft"],
  "cube.view.get": ["Read a Cube view's file", "Reading a Cube view's file"],
  "cube.view.edit": ["Saved a draft of a Cube view's file", "Saving a draft of a Cube view's file"],
  "cube.view.remove": ["Removed a Cube view", "Removing a Cube view"],
  "dbt.draft": ["Saved a dbt model's draft", "Saving a dbt model's draft"],
  "dbt.get": ["Read a dbt model's files", "Reading a dbt model's files"],
  "dbt.edit": ["Saved a draft of a dbt model's files", "Saving a draft of a dbt model's files"],
  "dbt.remove": ["Removed a dbt model", "Removing a dbt model"],
  "dbt.cleanup": ["Requested leftover table cleanup", "Requesting leftover table cleanup"],
  "dbt.cleanup.list": ["Found leftover tables", "Looking for leftover tables"],
  "dbt.snapshot.draft": ["Saved a dbt snapshot's draft", "Saving a dbt snapshot's draft"],
  "dbt.snapshot.get": ["Read a SQL snapshot", "Reading a SQL snapshot"],
  "dbt.snapshot.edit": ["Changed a SQL snapshot draft", "Changing a SQL snapshot draft"],
  "dbt.snapshot.remove": ["Removed a dbt snapshot", "Removing a dbt snapshot"],
  "dbt.project.get": ["Read the dbt project's files", "Reading the dbt project's files"],
  "dbt.project.edit": ["Changed the dbt project's draft", "Changing the dbt project's draft"],
  "dbt.seed.edit": ["Edited a seed row in draft", "Editing a seed row in draft"],
  "dbt.seed.draft": ["Saved a dbt seed's draft", "Saving a dbt seed's draft"],
  "dbt.seed.remove": ["Removed a dbt seed", "Removing a dbt seed"],
  "term.list": ["Read the business terms", "Reading the business terms"],
  "term.preview": ["Checked a business term", "Checking a business term"],
  "term.publish": ["Saved a business term", "Saving a business term"],
  "term.remove": ["Removed a business term", "Removing a business term"],
  "event.list": ["Read the events", "Reading the events"],
  "event.preview": ["Checked an event", "Checking an event"],
  "event.publish": ["Saved an event", "Saving an event"],
  "event.remove": ["Removed an event", "Removing an event"],
  "calendar.get": ["Checked the brand's calendar", "Checking the brand's calendar"],
  "context.assemble": [
    "Gathered what people wrote about this",
    "Gathering what people wrote about this",
  ],
  "context.get": ["Read the brand context", "Reading the brand context"],
  "context.publish": ["Saved the brand context", "Saving the brand context"],
  "brief.list": ["Read the company brief", "Reading the company brief"],
  "brief.add": ["Published a note to the company brief", "Publishing a note to the company brief"],
  "brief.remove": [
    "Removed a note from the company brief",
    "Removing a note from the company brief",
  ],
  "subject.resolve": ["Looked up what a name refers to", "Looking up what a name refers to"],
  "note.create": ["Drafted a note", "Drafting a note"],
  "note.revise": ["Revised a note's draft", "Revising a note's draft"],
  "note.publish": ["Published a note", "Publishing a note"],
  "note.supersede": ["Marked a note as replaced", "Marking a note as replaced"],
  "note.withdraw": ["Withdrew a note", "Withdrawing a note"],
  "note.get": ["Read a note", "Reading a note"],
  "note.list": ["Read the notes", "Reading the notes"],
  "note.history": ["Read a note's history", "Reading a note's history"],
  "memory.list": ["Read your saved preferences", "Reading your saved preferences"],
  "memory.learn": ["Checked a preference to remember", "Checking a preference to remember"],
  "memory.edit": ["Changed a saved preference", "Changing a saved preference"],
  "memory.undo": ["Undid a preference change", "Undoing a preference change"],
  "memory.forget": ["Forgot a preference", "Forgetting a preference"],
  "memory.receipt": ["Read a preference change", "Reading a preference change"],
  "memory.block.remove": [
    "Allowed a kind of preference to be learned again",
    "Allowing a kind of preference to be learned again",
  ],
  "discovery.consent.get": [
    "Read your memory and suggestion choices",
    "Reading your memory and suggestion choices",
  ],
  "discovery.consent.set": [
    "Changed your memory and suggestion choices",
    "Changing your memory and suggestion choices",
  ],
  "discovery.suggestions": ["Looked for work you repeat", "Looking for work you repeat"],
  "discovery.dismiss": ["Dismissed a suggestion", "Dismissing a suggestion"],
  "workspace.validate": ["Checked the workspace's files", "Checking the workspace's files"],
  "docs.search": ["Searched Dipper’s docs", "Searching Dipper’s docs"],
  "docs.get": ["Read Dipper’s docs", "Reading Dipper’s docs"],
  "guide.list": ["Checked the available guides", "Checking the available guides"],
  "guide.get": ["Read a guide", "Reading a guide"],
  "skill.list": ["Listed the skills", "Listing the skills"],
  "skill.get": ["Read a skill's steps", "Reading a skill's steps"],
  "skill.preview": ["Checked a skill", "Checking a skill"],
  "skill.publish": ["Saved a skill", "Saving a skill"],
  "skill.remove": ["Removed a skill", "Removing a skill"],
  "skill.resolve": ["Checked scoped skills", "Checking scoped skills"],
  "skill.propose": ["Proposed a skill for review", "Proposing a skill for review"],
  "skill.approve": ["Approved a skill proposal", "Approving a skill proposal"],
  "web.read": ["Read a web page", "Reading a web page"],
  "inbox.list": ["Checked your inbox", "Checking your inbox"],
  "inbox.get": ["Read an Inbox item", "Reading an Inbox item"],
  "inbox.request": ["Requested approval", "Requesting approval"],
  "inbox.mark": ["Updated an Inbox item", "Updating an Inbox item"],
  "feedback.file": ["Filed an issue with the Dipper team", "Filing an issue with the Dipper team"],
  "usage.totals": ["Checked daily usage totals", "Checking daily usage totals"],
  "usage.status": ["Checked the AI usage", "Checking the AI usage"],
  "usage.limits.set": ["Changed the AI spending limits", "Changing the AI spending limits"],
  "ai.settings.get": ["Checked the AI models in use", "Checking the AI models in use"],
  "ai.model.list": ["Listed a provider's AI models", "Listing a provider's AI models"],
  "ai.models.set": ["Changed the AI models", "Changing the AI models"],
  "freshness.list": ["Checked how fresh the data is", "Checking how fresh the data is"],
  "warehouse.catalog": [
    "Checked warehouse tables and views",
    "Checking warehouse tables and views",
  ],
  "warehouse.get": ["Checked which warehouse this is", "Checking which warehouse this is"],
  "analysis.run": ["Ran the analysis", "Running the analysis"],
  "warehouse.query": ["Queried the warehouse", "Querying the warehouse"],
  "schedule.status": ["Checked scheduled work", "Checking scheduled work"],
  "schedule.run": ["Ran scheduled work", "Running scheduled work"],
  "stack.config": ["Checked the stack settings", "Checking the stack settings"],
  "stack.migrate": ["Updated Dipper’s database tables", "Updating Dipper’s database tables"],
  "stack.get": ["Checked the stack versions", "Checking the stack versions"],
  "toolkit.get": ["Checked the toolkit version", "Checking the toolkit version"],
  "load.list": ["Listed the loads", "Listing the loads"],
  "load.start": ["Started a load", "Starting a load"],
  "load.schedule": ["Switched a load's schedule", "Switching a load's schedule"],
  "load.schedule.preview": ["Reviewed load schedules", "Reviewing load schedules"],
  "load.schedule.apply": ["Updated load schedules", "Updating load schedules"],
  "load.history": ["Checked a load's past days", "Checking a load's past days"],
  "load.history.preview": ["Sized a history load", "Sizing a history load"],
  "load.history.extend": ["Extended the history start", "Extending the history start"],
  "load.history.start": ["Started loading history", "Starting to load history"],
  "load.history.cancel": ["Stopped loading history", "Stopping the history load"],
  "load.history.adopt.preview": ["Checked copied history", "Checking copied history"],
  "load.history.adopt.apply": ["Started recording copied days", "Starting to record copied days"],
  "load.history.adopt.status": [
    "Read a check of copied history",
    "Reading a check of copied history",
  ],
  "load.history.trim.preview": ["Previewed a history trim", "Previewing a history trim"],
  "load.history.trim.apply": ["Started trimming older history", "Starting to trim older history"],
  "load.history.trim.status": ["Checked a history trim", "Checking a history trim"],
  "load.history.trim.rebuild": ["Started the reporting build", "Starting the reporting build"],
  "run.list": ["Checked what is running", "Checking what is running"],
  "run.history": ["Read the recent runs", "Reading the recent runs"],
  "run.get": ["Checked on a run", "Checking on a run"],
  "run.wait": ["Waited for a run", "Waiting for a run"],
  "run.logs": ["Read a run’s log", "Reading a run’s log"],
  "dagster.job.list": ["Read the jobs", "Reading the jobs"],
  "dagster.sensor.list": ["Read the sensors", "Reading the sensors"],
  "dagster.asset.list": ["Read the tables jobs build", "Reading the tables jobs build"],
  "run.cancel": ["Canceled a run", "Canceling a run"],
  "run.retry": ["Tried work again", "Trying work again"],
  "run.needing": ["Checked what needs someone", "Checking what needs someone"],
  whoami: ["Read who you are here", "Reading who you are here"],
  "person.name.set": ["Changed your name", "Changing your name"],
  "person.fluency.set": [
    "Changed how technical its words are",
    "Changing how technical its words are",
  ],
  "access.list": ["Read who is in each group", "Reading who is in each group"],
  "access.edit": ["Changed people and groups", "Changing people and groups"],
  "access.person.invite": ["Emailed an invite", "Emailing an invite"],
  "source.list": ["Listed the sources", "Listing the sources"],
  "source.tables": ["Read a source's tables", "Reading a source's tables"],
  "source.raw.look": ["Looked at raw tables", "Looking at raw tables"],
  "source.declare": ["Told dbt about raw tables", "Telling dbt about raw tables"],
  "source.declared": ["Read declared raw tables", "Reading declared raw tables"],
  "source.key.list": ["Checked which keys are set", "Checking which keys are set"],
  "source.key.form": ["Showed a key form", "Showing a key form"],
  "source.key.remove": ["Removed a source's key", "Removing a source's key"],
  "source.add": ["Turned on a source", "Turning on a source"],
  "source.remove": ["Turned off a source", "Turning off a source"],
  "source.table.options": [
    "Looked up what a source could load",
    "Looking up what a source could load",
  ],
  "source.table.key.check": ["Started a key check", "Starting a key check"],
  "source.set": ["Changed a source's settings", "Changing a source's settings"],
  "source.connection.name.set": ["Named a connection", "Naming a connection"],
  "source.table.set": ["Changed a table's settings", "Changing a table's settings"],
  "source.table.add": ["Added a table to a source", "Adding a table to a source"],
  "source.table.remove": ["Removed a table from a source", "Removing a table from a source"],
  "source.table.data.remove": [
    "Started deleting a removed table's rows",
    "Starting to delete a removed table's rows",
  ],
  "source.table.empty.preview": [
    "Counted an emptied table's rows",
    "Counting an emptied table's rows",
  ],
  "source.table.empty.apply": [
    "Started clearing an emptied table",
    "Starting to clear an emptied table",
  ],
  "source.table.empty.status": ["Checked an emptied table", "Checking an emptied table"],
  "source.data.remove": ["Started deleting a source's data", "Starting to delete a source's data"],
  "source.pipe.draft": ["Saved a pipe's draft", "Saving a pipe's draft"],
  "source.pipe.test": ["Tried a pipe's code offline", "Trying a pipe's code offline"],
  "source.pipe.list": ["Read the published pipes", "Reading the published pipes"],
  "source.pipe.get": ["Read a pipe's setup", "Reading a pipe's setup"],
  "source.pipe.diagnose": ["Started a test of a pipe", "Starting a test of a pipe"],
  "source.pipe.diagnose.get": ["Read a test of a pipe", "Reading a test of a pipe"],
  "source.pipe.remove": ["Unpublished a pipe", "Unpublishing a pipe"],
  "alert.list": ["Read your alerts", "Reading your alerts"],
  "alert.get": ["Read an alert", "Reading an alert"],
  "alert.create": ["Made an alert", "Making an alert"],
  "alert.update": ["Changed an alert", "Changing an alert"],
  "alert.run": ["Ran an alert", "Running an alert"],
  "alert.pause": ["Paused an alert", "Pausing an alert"],
  "alert.resume": ["Turned an alert back on", "Turning an alert back on"],
  "alert.remove": ["Removed an alert", "Removing an alert"],
  "alert.preview": ["Ran an alert's check", "Running an alert's check"],
  "alert.runs": ["Read an alert's runs", "Reading an alert's runs"],
  "alert.from_dataset": ["Worked out an alert's query", "Working out an alert's query"],
  "routine.list": ["Read your routines", "Reading your routines"],
  "routine.get": ["Read a routine", "Reading a routine"],
  "routine.create": ["Made a routine", "Making a routine"],
  "routine.update": ["Changed a routine", "Changing a routine"],
  "routine.pause": ["Paused a routine", "Pausing a routine"],
  "routine.resume": ["Turned a routine back on", "Turning a routine back on"],
  "routine.remove": ["Removed a routine", "Removing a routine"],
  "routine.run": ["Ran a routine", "Running a routine"],
  "routine.runs": ["Read a routine's runs", "Reading a routine's runs"],
  "routine.grant.revoke": ["Revoked a routine permission", "Revoking a routine permission"],
  // Servers outside Dipper whose tools the chat can use, not Dipper's own MCP server.
  "mcp.list": ["Checked the MCP servers", "Checking the MCP servers"],
  "mcp.tool.find": ["Looked for an MCP server's tool", "Looking for an MCP server's tool"],
  "mcp.tool.get": ["Read how an MCP tool works", "Reading how an MCP tool works"],
  "mcp.call": ["Used an MCP server's tool", "Using an MCP server's tool"],
  "mcp.server.add": ["Added an MCP server", "Adding an MCP server"],
  "mcp.server.edit": ["Changed an MCP server", "Changing an MCP server"],
  "mcp.server.remove": ["Removed an MCP server", "Removing an MCP server"],
  "mcp.limit.set": [
    "Changed what an MCP server's tools may do",
    "Changing what an MCP server's tools may do",
  ],
  "mcp.choice.set": [
    "Changed what an MCP server's tools may do for you",
    "Changing what an MCP server's tools may do for you",
  ],
  "command.list": COMMANDS,
  "command.describe": COMMANDS,
  run_command: ["Tried to run a command", "Starting a command"],
  ask: ["Asked you a question", "Asking you a question"],
  plan: ["Updated the plan", "Planning the work"],
  publish_cube_drafts: ["Asked to make several changes", "Asking to make several changes"],
  ask_together: ["Asked to make several changes", "Asking to make several changes"],
  report_gap: [
    "Told the Dipper team what it couldn't answer",
    "Telling the Dipper team what it couldn't answer",
  ],
  "view.screenshot": ["Took a screenshot of an app", "Taking a screenshot of an app"],
  "view.open": ["Changed what you're looking at", "Changing what you're looking at"],
};

/**
 * Commands that change a draft. The single-op names, such as app.component.add, are gone, but
 * conversations saved before then still show them.
 */
const DRAFT_PARTS = /^app\.(component|layout|dataset|input|callout|draft)\./;

function wordsFor({ tool, mcp }: Pick<Ran, "tool" | "mcp">): Words {
  if (mcp !== undefined) {
    const named = `${mcp.tool} from ${mcp.server}`;
    return [`Used ${named}`, `Using ${named}`];
  }
  return WORDS[tool] ?? (DRAFT_PARTS.test(tool) ? DRAFT : [`Ran ${tool}`, `Running ${tool}`]);
}

/** Whether a current command or tool has its own plain-words label. */
export function hasStepWords(tool: string): boolean {
  return Object.hasOwn(WORDS, tool);
}

/** What a command did, such as "Published an app", for a list of what people did. */
export const doneText = (tool: string): string => wordsFor({ tool })[0];

/** The progress line while a command runs, such as "Querying the data…". */
export function workingText(step: Pick<Ran, "tool" | "mcp">): string {
  return `${wordsFor(step)[1]}…`;
}

const times = (count: number): string => (count === 2 ? "twice" : `${String(count)} times`);

/** "Queried the data · twice, 1 didn't work", from how often a step ran and how often it failed. */
function line(done: string, count: number, failed: number): string {
  if (count === 1) {
    return failed === 0 ? done : `${done} · didn't work`;
  }
  return `${done} · ${times(count)}${failed === 0 ? "" : `, ${String(failed)} didn't work`}`;
}

/** One line for each thing the steps did, in the order each first ran, with repeats counted. */
export function activityLines(steps: readonly Ran[]): string[] {
  const seen = new Map<string, { count: number; failed: number }>();
  for (const step of steps) {
    const [done] = wordsFor(step);
    const before = seen.get(done) ?? { count: 0, failed: 0 };
    seen.set(done, {
      count: before.count + 1,
      failed: before.failed + (step.ok === false ? 1 : 0),
    });
  }
  return Array.from(seen, ([done, { count, failed }]) => line(done, count, failed));
}
