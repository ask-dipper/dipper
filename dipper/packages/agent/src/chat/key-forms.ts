// Saved tool results describe the day a question was asked. A key form is
// still actionable, so never offer it using an old destination or key status.
import { isDeepStrictEqual } from "node:util";
import { ConnectionKeyForm, KeyForm, type Envelope } from "@dipper/core";
import { Value } from "typebox/value";
import type { HistoryItem } from "../browser.ts";

/** Runs a command as the conversation's owner. */
type RunForOwner = (name: string, input: object) => Promise<Envelope>;

type Shown = Extract<HistoryItem, { type: "tool_result" }>;
type Forms = Pick<Shown, "keyForm" | "connectionForm">;

/** A source's form as it is now, or undefined once its destination changed. */
async function sourceFormNow(previous: KeyForm, run: RunForOwner): Promise<KeyForm | undefined> {
  const { source, connection } = previous;
  const input = connection === undefined ? { source } : { source, connection };
  const reply = await run("source.key.form", input);
  const form = reply.ok && Value.Check(KeyForm, reply.result) ? reply.result : undefined;
  return form?.file === previous.file && isDeepStrictEqual(form.hosts, previous.hosts)
    ? form
    : undefined;
}

/** An outside API's form as it is now, or undefined once someone saved other details since. */
async function connectionFormNow(
  previous: ConnectionKeyForm,
  run: RunForOwner,
): Promise<ConnectionKeyForm | undefined> {
  const { id, key: _key, replaces, ...details } = previous;
  const reply = await run("connection.key.form", { connection: id, ...details });
  const form = reply.ok && Value.Check(ConnectionKeyForm, reply.result) ? reply.result : undefined;
  return form?.key.set === true || form?.replaces === replaces ? form : undefined;
}

/** Read each form once, with the owner's current permissions.
 * Leave the original transcript alone. A removed source or a destination
 * change needs a new request before anyone can enter a credential. */
export async function refreshKeyForms(
  items: HistoryItem[],
  run: RunForOwner,
): Promise<HistoryItem[]> {
  const read = new Map<string, Forms>();
  const refreshed = async ({ keyForm, connectionForm }: Forms): Promise<Forms> => {
    const source = keyForm && (await sourceFormNow(keyForm, run));
    const outside = connectionForm && (await connectionFormNow(connectionForm, run));
    return { ...(source && { keyForm: source }), ...(outside && { connectionForm: outside }) };
  };
  const history: HistoryItem[] = [];
  for (const item of items) {
    if (item.type !== "tool_result" || (item.keyForm ?? item.connectionForm) === undefined) {
      history.push(item);
      continue;
    }
    const { keyForm, connectionForm, ...step } = item;
    const shown: Forms = { ...(keyForm && { keyForm }), ...(connectionForm && { connectionForm }) };
    const name = JSON.stringify(shown);
    const now = read.get(name) ?? (await refreshed(shown));
    read.set(name, now);
    history.push({ ...step, ...now });
  }
  return history;
}
