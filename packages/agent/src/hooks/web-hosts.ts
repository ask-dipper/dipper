// web.read asks the person before the first read from each new host in a conversation, so the agent
// can't quietly send data to a site inside a URL (concept/agent-runtime.md#untrusted-content). The
// hook only refuses: a host joins the conversation's list only when the person allows it, through
// their answer, never through anything the AI model calls.
import { grantMatches, grantTargetOf, type Routine, type RoutineGrantTarget } from "@dipper/core";
import type { Context as PiContext } from "@earendil-works/chord/context";
import type { HookApi, ToolHookCall } from "@earendil-works/pi-durable";
import { QuestionsDoc } from "../conversations/docs.ts";
import type { Question } from "../browser.ts";
import {
  pendingGrantOf,
  recurringRoutineFor,
  routineGrantOption,
} from "../routines/routine-grants.ts";
import { ownerContext, type Runtime } from "../runtime.ts";
import { ALLOW, ALLOW_ONCE } from "../conversations/permission-choices.ts";
import { webReadUrl } from "../command-runtime/result-label.ts";

/** The host a web.read call reads from, or undefined for any other call or a URL that isn't one. */
function webHost(url: string | undefined): string | undefined {
  return url === undefined ? undefined : URL.parse(url)?.host.toLowerCase();
}

/** The question Dipper asks before the first read from a host. */
function hostQuestion(host: string): Question {
  return {
    header: "Web page",
    question: `Let Dipper read pages from ${host} in this conversation?`,
    options: [
      { label: ALLOW, description: `Read pages from ${host} for the rest of this conversation.` },
      { label: "Don't allow", description: "Don't read from this site." },
    ],
  };
}

function routineHostQuestion(host: string, routine: Routine, target: RoutineGrantTarget): Question {
  return {
    header: "Web page",
    question: `Let Dipper read pages from ${host} in this conversation?`,
    options: [
      { label: ALLOW_ONCE, description: `Read pages from ${host} during this run only.` },
      routineGrantOption(routine, target),
      { label: "Don't allow", description: "Don't read from this site." },
    ],
  };
}

/** Refuses a web.read from a host or unapproved URL target, and asks the person. */
export async function checkHost(
  runtime: Runtime,
  call: ToolHookCall,
  api: HookApi,
  context: PiContext,
): Promise<{ readonly block: string } | undefined> {
  const url = webReadUrl(call);
  const host = webHost(url);
  if (host === undefined || url === undefined) {
    return undefined;
  }
  const as = await ownerContext(runtime, api, api.conversationId, context);
  // Without a web reader, web.read says so itself, so there is nothing to ask the person.
  if (as.web === undefined) {
    return undefined;
  }
  const doc = await api.snapshot(QuestionsDoc, api.conversationId, context);
  if (doc?.hosts.includes(host) === true) {
    return undefined;
  }
  const routine = await recurringRoutineFor(as, api.conversationId);
  if (routine !== undefined && routine.grants.some((g) => grantMatches(g, "web.read", { url }))) {
    return undefined;
  }
  const grantable = routine === undefined ? undefined : grantTargetOf("web.read", { url });
  const id = `host-${call.id}`;
  await runtime.harness().commit(async (tx) => {
    const questions = await tx.doc(QuestionsDoc, api.conversationId);
    const asked = questions.open.some(
      (open) =>
        open.id === id || (open.host === host && open.routineGrant?.target === grantable?.target),
    );
    if (!asked) {
      const question =
        routine !== undefined && grantable !== undefined
          ? routineHostQuestion(host, routine, grantable)
          : hostQuestion(host);
      questions.open.push({
        id,
        kind: "host",
        host,
        questions: [question],
        ...(routine !== undefined && grantable !== undefined
          ? { routineGrant: pendingGrantOf(routine, "web.read", grantable) }
          : {}),
      });
    }
  }, context);
  return {
    block: `Dipper asked the person whether you may read pages from ${host}. End your turn now; their answer arrives as their next message.`,
  };
}
