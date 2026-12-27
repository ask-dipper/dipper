// web.read asks the person before the first read from each new host in a conversation, so the agent
// can't quietly send data to a site inside a URL (concept/agent-runtime.md#untrusted-content). The
// hook only refuses: a host joins the conversation's list only when the person allows it, through
// their answer, never through anything the AI model calls.
import { grantMatches, personKey } from "@dipper/core";
import type { Context as PiContext } from "@earendil-works/chord/context";
import type { HookApi, ToolHookCall } from "@earendil-works/pi-durable";
import { hostAllowed, openQuestions } from "../conversations/questions-state.ts";
import type { Question } from "../browser.ts";
import { grantOffer, recurringRoutineFor, withGrantOption } from "../routines/routine-grants.ts";
import { senderContext, type Runtime } from "../runtime.ts";
import { ALLOW } from "../conversations/permission-choices.ts";
import { webReadUrl } from "../content/result-label.ts";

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
  const as = await senderContext(runtime, api, api.conversationId, context);
  // Without a web reader, web.read says so itself, so there is nothing to ask the person.
  if (as.web === undefined) {
    return undefined;
  }
  const by = personKey(as.person.email);
  if (await hostAllowed(api, api.conversationId, { by, host }, context)) {
    return undefined;
  }
  const routine =
    as.origin?.fromMessage === true ? undefined : await recurringRoutineFor(as, api.conversationId);
  if (routine !== undefined && routine.grants.some((g) => grantMatches(g, "web.read", { url }))) {
    return undefined;
  }
  const offer = grantOffer(routine, "web.read", { url });
  const once = `Read pages from ${host} during this run only.`;
  const question = hostQuestion(host);
  await runtime.harness().commit(async (tx) => {
    await openQuestions(tx, api.conversationId, {
      id: `host-${call.id}`,
      by,
      kind: "host",
      host,
      questions: [offer === undefined ? question : withGrantOption(question, offer, once)],
      ...(offer === undefined ? {} : { routineGrant: offer.grant }),
    });
  }, context);
  return {
    block: `Dipper asked the person whether you may read pages from ${host}. End your turn now; their answer arrives as their next message.`,
  };
}
