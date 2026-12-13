// Saved tool results describe the day a question was asked. A key form is
// still actionable, so never offer it using an old destination or key status.
import { runAs } from "../command-runtime/run-as.ts";
import type { AgentContext } from "../runtime.ts";
import { isDeepStrictEqual } from "node:util";
import { KeyForm } from "@dipper/core";
import { Value } from "typebox/value";
import type { HistoryItem } from "../browser.ts";

async function currentForm(
  { source, connection }: KeyForm,
  context: AgentContext,
): Promise<KeyForm | undefined> {
  const input = connection === undefined ? { source } : { source, connection };
  const reply = await runAs("source.key.form", input, context);
  return reply.ok && Value.Check(KeyForm, reply.result) ? reply.result : undefined;
}

/** Read the form once per connection, with the owner's current permissions.
 * Leave the original transcript alone. A removed source or a destination
 * change needs a new request before anyone can enter a credential. */
export async function refreshKeyForms(
  items: HistoryItem[],
  contextOf: () => Promise<AgentContext>,
): Promise<HistoryItem[]> {
  const forms = new Map<string, KeyForm | undefined>();
  let context: AgentContext | undefined;
  const history: HistoryItem[] = [];
  for (const item of items) {
    if (item.type !== "tool_result" || item.keyForm === undefined) {
      history.push(item);
      continue;
    }
    const { keyForm: previous, ...step } = item;
    const name = JSON.stringify([previous.source, previous.connection]);
    if (!forms.has(name)) {
      context ??= await contextOf();
      forms.set(name, await currentForm(previous, context));
    }
    const form = forms.get(name);
    const same = form?.file === previous.file && isDeepStrictEqual(form.hosts, previous.hosts);
    history.push(same ? { ...step, keyForm: form } : step);
  }
  return history;
}
