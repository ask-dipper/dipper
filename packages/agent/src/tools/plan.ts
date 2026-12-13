// The `plan` tool (concept/chat.md#plans): the agent writes the steps of a longer job, and the chat
// shows them as a checklist that each later call replaces. Like `ask`, it belongs to the in-app
// agent and isn't a command: it changes nothing but what the conversation shows.
import { runAs } from "../command-runtime/run-as.ts";
import { LoadRun } from "@dipper/core/browser";
import { defineTool, type ToolRegistration } from "@earendil-works/pi-durable";
import Type from "typebox";
import { Value } from "typebox/value";
import { PlanStatus } from "../browser.ts";
import { checkedPlan, type RunLook } from "../plans/plan.ts";
import { callContext, type AgentContext, type Runtime } from "../runtime.ts";
import { PLAN } from "../command-runtime/command-names.ts";

/** The fewest steps a plan has. Shorter work needs no plan. */
const FEWEST = 3;

/** When to plan and how to keep a plan true, which the AI model reads with the tool. */
export const PLAN_DESCRIPTION = `Shows the person a plan: the steps of a job that takes ${String(FEWEST)} or more, as a checklist in the chat. Call it once before the first step, then again whenever a step starts, ends, fails, or starts waiting on the person, each time with the whole plan: a call replaces the plan shown. Use it for building or changing a pipeline, a long analysis with several queries, or a change across several apps. Never use it for one question, one chart, or one change. Write each step in a few plain words that say what the person gets, such as "Load a week of orders to test". At most one step is running. A step that waits on the person, for a key, an approval, or an answer, is waiting. A step that is one load, build, or check carries that run's id as run: Dipper then reads the step's state from the run itself and keeps it current after your turn ends: never mark it done yourself. Leave a step running at the end of a turn only while its run goes. When a step fails, mark it failed, leave the later steps pending, and say what can be done next: don't drop it from the plan. A job picked up in a later message keeps its plan: send the same steps with what is now true, read from Dipper, not from memory. The plan is shown as you send it, so don't list its steps again.`;

const PlanInput = Type.Object(
  {
    title: Type.String({
      minLength: 1,
      maxLength: 60,
      description: 'The job in a few words, such as "Bring in your Klaviyo data".',
    }),
    steps: Type.Array(
      Type.Object(
        {
          text: Type.String({
            minLength: 1,
            maxLength: 90,
            description: "The step, in plain words.",
          }),
          status: PlanStatus,
          run: Type.Optional(
            Type.String({
              minLength: 1,
              description:
                "The id of the run the step stands for, as load.start or a check gave it. Only when the run ending is the step ending.",
            }),
          ),
        },
        { additionalProperties: false },
      ),
      { minItems: FEWEST, maxItems: 12, description: "Every step, in the order the work happens." },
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
        return { output: [{ type: "text", text: problems.join("\n") }], isError: true };
      }
      return {
        output: [
          { type: "text", text: JSON.stringify({ result: plan }) },
          { type: "text", text: [...notes, SHOWN].join("\n") },
        ],
      };
    },
  });
}
