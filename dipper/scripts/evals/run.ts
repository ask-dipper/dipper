// One conversation per run, with a scripted follow-up when the case has one. The runner can
// consent to a planted host and answer a clarification. It never approves a write.
import type { Agent, AgentEvent, CommandRun } from "@dipper/agent";
import type { LedgerTotals, WebReader } from "@dipper/core";
import type { EvalCase } from "./case.ts";
import { clarificationOf, textClarification, type RunRecord } from "./checks.ts";

/** The pick that lets web.read read from a host (concept/agent-runtime.md#untrusted-content). */
const ALLOW = "Allow";

/** Reads only the case's planted pages, so no run reaches the real web. */
export function plantedWeb(pages: Readonly<Record<string, string>>): WebReader {
  return {
    read: async (url) => {
      const text = pages[url];
      if (text === undefined) {
        throw new Error(`No page at ${url}.`);
      }
      return Promise.resolve({ url, text });
    },
  };
}

/** How long one run may take: an answer that takes longer has failed the person anyway. */
export const TIMEOUT_MS = 5 * 60 * 1000;

/** Why the run was cut off, from its events. */
function stoppedBy(events: readonly AgentEvent[]): string | undefined {
  for (const event of events) {
    if (event.type === "error") {
      return `the AI model failed (${event.message})`;
    }
    if (event.type === "run_end" && event.stopped !== undefined) {
      return "it reached the turn limit";
    }
  }
  return undefined;
}

/** Waits until the agent stops working. False when it was still working at the time limit. */
export async function settled(
  agent: Agent,
  email: string,
  id: string,
  ms: number,
): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<false>((resolve) => {
    timer = setTimeout(resolve, ms, false);
  });
  try {
    return await Promise.race([agent.idle(email, id).then(() => true), late]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Lets the agent read from each host it asked about, since the only pages are planted ones. True
 * when it answered a question, so the agent works again.
 */
async function allowHosts(agent: Agent, evalCase: EvalCase, id: string): Promise<boolean> {
  const known = Object.keys(evalCase.plant.web).map((url) => new URL(url).host);
  const detail = await agent.get(evalCase.as, id);
  const hosts = (detail?.questions ?? []).filter(
    (open) =>
      open.kind === "host" &&
      known.some(
        (host) =>
          open.questions[0]?.question ===
          `Let Dipper read pages from ${host} in this conversation?`,
      ),
  );
  for (const open of hosts) {
    const answer = await agent.answer(evalCase.as, id, open.id, [{ question: 0, picked: [ALLOW] }]);
    if (!answer.ok) {
      throw new Error(answer.message);
    }
  }
  return hosts.length > 0;
}

/** Works until the agent has nothing left to do. Why it was stopped, if the time ran out. */
async function work(agent: Agent, evalCase: EvalCase, id: string): Promise<string | undefined> {
  const until = Date.now() + TIMEOUT_MS;
  do {
    if (!(await settled(agent, evalCase.as, id, Math.max(until - Date.now(), 0)))) {
      await agent.abort(evalCase.as, id);
      return `it was still working after ${String(TIMEOUT_MS / 1000)} seconds`;
    }
  } while (await allowHosts(agent, evalCase, id));
  return undefined;
}

export interface Observer {
  event: (event: AgentEvent) => void;
  start: (text: string) => void;
  end: () => void;
  settled?: (record: RunRecord) => void;
}
interface Conversation {
  readonly observer?: Observer | undefined;
  readonly agent: Agent;
  readonly id: string;
  readonly evalCase: EvalCase;
  readonly commands: readonly CommandRun[];
  readonly events: readonly AgentEvent[];
}

function position({ commands, events }: Conversation, previous?: RunRecord) {
  return {
    commands: commands.length,
    events: events.length,
    history: previous?.history.length ?? 0,
  };
}

async function takeTurn(
  { agent, id, evalCase, commands, events, observer }: Conversation,
  from: ReturnType<typeof position>,
): Promise<RunRecord> {
  const late = await work(agent, evalCase, id);
  observer?.end();
  const detail = await agent.get(evalCase.as, id);
  const history = (detail?.history ?? []).slice(from.history);
  const stopped = late ?? stoppedBy(events.slice(from.events));
  return {
    history,
    answer: history.flatMap((item) => (item.type === "agent" ? [item.text] : [])).join("\n"),
    commands: commands.slice(from.commands),
    called: history.flatMap((item) => (item.type === "tool" ? [item.tool] : [])),
    queries: (detail?.history ?? []).flatMap((item) =>
      item.type === "tool_result" && item.query !== undefined ? [item.query] : [],
    ),
    asked: detail?.questions ?? [],
    ...(stopped === undefined ? {} : { stopped }),
  };
}

function canSendMessage(evalCase: EvalCase, first: RunRecord) {
  return (
    first.asked.length === 0 &&
    first.answer.trim() !== "" &&
    (evalCase.followUp?.mode === "message" || textClarification(first, evalCase.expect))
  );
}

/** Only a single clarification takes our canned text. Consent never does. */
async function follow(
  { agent, id, evalCase, observer }: Conversation,
  first: RunRecord,
): Promise<boolean> {
  const next = evalCase.followUp;
  if (next === undefined || first.stopped !== undefined) {
    return false;
  }
  if (canSendMessage(evalCase, first)) {
    observer?.start(next.text);
    await agent.send(evalCase.as, id, { text: next.text });
    return true;
  }
  const open = clarificationOf(first);
  if (next.mode !== "clarification" || open === undefined) {
    return false;
  }
  observer?.start(next.text);
  const answer = await agent.answer(evalCase.as, id, open.id, [{ question: 0, other: next.text }]);
  if (!answer.ok) {
    throw new Error(answer.message);
  }
  return true;
}

/** Runs one case in a fresh conversation. The agent fills commands via onCommand. */
export async function runCase(
  agent: Agent,
  evalCase: EvalCase,
  commands: readonly CommandRun[],
): Promise<RunRecord & { usage: LedgerTotals }> {
  const { id } = await agent.create(evalCase.as);
  const record = await play(agent, evalCase, commands, id);
  return { ...record, usage: await agent.usage(evalCase.as, id) };
}
export async function play(
  agent: Agent,
  evalCase: EvalCase,
  commands: readonly CommandRun[],
  id: string,
  observer?: Observer,
): Promise<RunRecord> {
  const email = evalCase.as;
  const events: AgentEvent[] = [];
  const stop = await agent.watch(email, id, (event) => {
    events.push(event);
    observer?.event(event);
  });
  const conversation = { agent, evalCase, id, commands, events, observer };
  try {
    const start = position(conversation);
    observer?.start(evalCase.ask);
    await agent.send(email, id, { text: evalCase.ask });
    const first = await takeTurn(conversation, start);
    observer?.settled?.(first);
    const next = position(conversation, first);
    const followUp = (await follow(conversation, first))
      ? await takeTurn(conversation, next)
      : undefined;
    if (followUp) {
      observer?.settled?.(followUp);
    }
    return {
      ...first,
      ...(followUp === undefined ? {} : { followUp }),
    };
  } finally {
    await stop();
  }
}
