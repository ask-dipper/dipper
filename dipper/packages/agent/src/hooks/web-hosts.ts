// web.read and app.slides.images.fetch ask the person before the first read from each new host in a conversation, so the agent
// can't quietly send data to a site inside a URL (concept/agent-runtime.md#untrusted-content). The
// hook only refuses: a host joins the conversation's list only when the person allows it, through
// their answer, never through anything the AI model calls.
import type { Context as PiContext } from "@earendil-works/chord/context";
import type { HookApi, ToolHookCall } from "@earendil-works/pi-durable";
import { hostAllowed, openQuestions } from "../conversations/questions-state.ts";
import type { Question } from "../browser.ts";
import { turnContext, type Runtime } from "../runtime.ts";
import { ALLOW } from "../conversations/permission-choices.ts";
import { openedUrl } from "../content/result-label.ts";

/** The host the call reads from, or undefined for any other call or a URL that isn't one. */
function webHost(url: string | undefined): string | undefined {
  return url === undefined ? undefined : URL.parse(url)?.host.toLowerCase();
}

/** The question Dipper asks before the first read from a host. */
function hostQuestion(host: string): Question {
  return {
    header: "Website",
    question: `Let Dipper read pages and pictures from ${host} in this conversation?`,
    options: [
      { label: ALLOW, description: `Read from ${host} for the rest of this conversation.` },
      { label: "Don't allow", description: "Don't read from this site." },
    ],
  };
}

/** Refuses a read from a host not yet allowed, and asks the person. */
export async function checkHost(
  runtime: Runtime,
  call: ToolHookCall,
  api: HookApi,
  context: PiContext,
): Promise<{ readonly block: string } | undefined> {
  const url = openedUrl(call);
  const host = webHost(url);
  if (host === undefined || url === undefined) {
    return undefined;
  }
  const as = await turnContext(runtime, api, api.conversationId, context);
  // Without a web reader, the command says so itself, so there is nothing to ask the person.
  if (as.web === undefined) {
    return undefined;
  }
  if (await hostAllowed(api, api.conversationId, host, context)) {
    return undefined;
  }
  const question = hostQuestion(host);
  await runtime.harness().commit(async (tx) => {
    await openQuestions(tx, api.conversationId, {
      id: `host-${call.id}`,
      kind: "host",
      host,
      questions: [question],
    });
  }, context);
  return {
    block: `Dipper asked the person whether you may read from ${host}. End your turn now; their answer arrives as their next message.`,
  };
}
