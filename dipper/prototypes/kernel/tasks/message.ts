// Tells the person something. Stands in for Dipper's Inbox.
import Type, { type Static } from "typebox";
import type { Db } from "../kernel/db.ts";
import type { Task } from "../kernel/types.ts";

const Input = Type.Object({ title: Type.String(), body: Type.String() });

export const message = (db: Db, show: (title: string, body: string, person: string) => void = () => undefined): Task => ({
  name: "message.send",
  about: "Sends the person a message",
  input: Input,
  output: Type.Object({ sent: Type.Boolean() }),
  changes: true,
  safeAgain: true,
  ask: () => undefined, // It only reaches the person it runs as.
  async run({ title, body }: Static<typeof Input>, call) {
    await db.query("CREATE TABLE IF NOT EXISTS message (id text PRIMARY KEY, person text, title text, body text, at timestamptz)");
    const added = await db.query("INSERT INTO message VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING RETURNING id", [
      call.id, call.person, title, body, call.now,
    ]);
    if (added.length > 0) show(title, body, call.person);
    return { result: { sent: true } };
  },
});
