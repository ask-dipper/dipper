// The `plan` tool (concept/chat.md#plans): the agent writes the steps of a longer job, and the chat
// shows them as a checklist that each later call replaces. Like `ask`, it belongs to the in-app
// agent and isn't a command: it changes nothing but what the conversation shows.
import { runAs } from "../command-runtime/run-as.ts";
import { LoadRun } from "@dipper/core/browser";
import { defineTool, type ToolRegistration } from "@earendil-works/pi-durable";
import Type from "typebox";
import { Value } from "typebox/value";
import { PlanStatus } from "../browser.ts";
import { failed } from "../content/blocks.ts";
import { ActiveWorkDoc } from "../conversations/docs.ts";
import { checkedPlan, type RunLook } from "../plans/plan.ts";
import { syncPlanRun } from "../plans/work-run.ts";
import { callContext, type AgentContext, type Runtime } from "../runtime.ts";
import { PLAN } from "../content/command-names.ts";

/** The fewest steps a plan has. Shorter work needs no plan. */
const FEWEST = 3;

/** When to plan and how to keep a plan true, which the AI model reads with the tool. */
const PLAN_DESCRIPTION = `Show a checklist for jobs of ${String(FEWEST)}+ steps (pipelines, long analyses, multi-app work), never a single question, chart or change. Send all steps before starting and on each status change; don't repeat them in prose. Name outcomes plainly. At most one step runs; use waiting for user input. Attach the run ID for a single load, build or check. Dipper tracks it; never mark it done yourself. Only active runs can stay running after your turn. Mark failures failed, leave later steps pending and explain what to do next. Dipper automatically backs the plan with a long-running run (r_*) so it survives across conversations; pass workRun when resuming an existing run from run.list / run.get. On resuming, refresh the same plan from Dipper, not memory.`;

const PlanInput = Type.Object(
  {
    title: Type.String({
      minLength: 1,
      maxLength: 60,
      description: "Brief job title.",
    }),
    workRun: Type.Optional(
      Type.String({
        pattern: "^r_",
        description:
          "Existing long-running run ID (r_...) to attach to and update, such as when resuming work from another conversation.",
      }),
    ),
    steps: Type.Array(
      Type.Object(
        {
          text: Type.String({
            minLength: 1,
            maxLength: 90,
            description: "What this step delivers.",
          }),
          status: PlanStatus,
          run: Type.Optional(
            Type.String({
              minLength: 1,
              description: "Run ID, only if the step ends when this run ends.",
            }),
          ),
        },
        { additionalProperties: false },
      ),
      { minItems: FEWEST, maxItems: 12, description: "All steps in order." },
    ),
  },
  { additionalProperties: false },
);

/** What the tool reads of run.get's result. */
const { status } = LoadRun.properties;
const Read = Type.Object({ status });

/** How a run stands, read as the person with run.get. */
async function lookAt(run: string, as: AgentContext): Promise<RunLook> {
  const envelope = await runAs("run.get", { run }, as);
  if (envelope.ok) {
    return Value.Check(Read, envelope.result)
      ? { found: true, status: envelope.result.status }
      : undefined;
  }
  // Any other failure, such as no Dagster being set up, leaves the agent's word standing.
  return envelope.error.code === "not_found" ? { found: false } : undefined;
}

const SHOWN =
  "Dipper shows this plan to the person. Don't write the steps out again in your answer: say what happened and what comes next.";

export function planTool(runtime: Runtime): ToolRegistration {
  return defineTool({
    name: PLAN,
    description: PLAN_DESCRIPTION,
    parameters: PlanInput,
    // It only reads runs and returns the plan, so a rerun is harmless.
    replay: "safe",
    execute: async (args, api, context) => {
      const as = await callContext(runtime, api, context);
      const { plan, notes, problems } = await checkedPlan(args, async (run) => lookAt(run, as));
      if (problems.length > 0) {
        return failed(problems.join("\n"));
      }
      const active = await api.snapshot(ActiveWorkDoc, api.conversationId, context);
      const synced = await syncPlanRun({
        plan,
        conversationId: String(api.conversationId),
        callId: api.callId,
        requestedRun: args.workRun,
        activeRun: active?.run,
        runCommand: async (name, input) => runAs(name, input, as),
      });
      if (synced.problem !== undefined) {
        return failed(synced.problem);
      }
      if (synced.nextActiveRun !== active?.run) {
        await api.commit(async (tx) => {
          const doc = await tx.doc(ActiveWorkDoc, api.conversationId);
          if (synced.nextActiveRun === undefined) {
            delete doc.run;
          } else {
            doc.run = synced.nextActiveRun;
          }
        }, context);
      }
      const result = synced.workRun === undefined ? plan : { ...plan, workRun: synced.workRun };
      const tracked =
        synced.workRun === undefined
          ? []
          : [
              `Tracked on run ${synced.workRun}. Use run.note or run.update to record decisions, artifacts, or handoff notes across conversations.`,
            ];
      return {
        output: [
          { type: "text", text: JSON.stringify({ result }) },
          { type: "text", text: [...notes, ...tracked, SHOWN].join("\n") },
        ],
      };
    },
  });
}
