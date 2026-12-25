// A made-up helpdesk, kept in the same database so that several processes can share it.
import type { Db } from "../../kernel/db.ts";
import type { Desk, Message } from "./desk.ts";

export interface FakeDesk extends Desk {
  readonly setup: () => Promise<void>;
  readonly write: (conversation: string, customer: string, text: string, by?: "customer" | "staff") => Promise<void>;
}

export function fakeDesk(db: Db): FakeDesk {
  return {
    async setup() {
      await db.query("CREATE TABLE IF NOT EXISTS desk (id text PRIMARY KEY, customer text, assigned boolean DEFAULT false)");
      await db.query("CREATE TABLE IF NOT EXISTS desk_message (id bigserial PRIMARY KEY, desk text, by text, text text, ref text UNIQUE)");
    },
    async write(conversation, customer, text, by = "customer") {
      await db.query("INSERT INTO desk VALUES ($1, $2) ON CONFLICT DO NOTHING", [conversation, customer]);
      await db.query("INSERT INTO desk_message (desk, by, text) VALUES ($1, $2, $3)", [conversation, by, text]);
      if (by === "staff") await db.query("UPDATE desk SET assigned = true WHERE id = $1", [conversation]);
    },
    async read(conversation) {
      const [row] = await db.query("SELECT customer, assigned FROM desk WHERE id = $1", [conversation]);
      const messages = await db.query("SELECT id::text, by, text FROM desk_message WHERE desk = $1 ORDER BY desk_message.id", [conversation]);
      return { customer: String(row?.["customer"]), assigned: row?.["assigned"] === true, messages: messages as unknown as Message[] };
    },
    async send(conversation, text, ref) {
      await db.query("INSERT INTO desk_message (desk, by, text, ref) VALUES ($1, 'us', $2, $3) ON CONFLICT DO NOTHING", [conversation, text, ref]);
    },
    async assign(conversation) {
      await db.query("UPDATE desk SET assigned = true WHERE id = $1", [conversation]);
    },
  };
}
