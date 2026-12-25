// Takes the requests meant for Klaviyo and keeps them, so they can be read. Nothing is sent.
import type { Sql } from "../../kernel/db.ts";
import type { Klaviyo } from "./segments.ts";

export function mockKlaviyo(sql: Sql): Klaviyo {
  return async (key, path, data) => {
    await sql.query("CREATE TABLE IF NOT EXISTS klaviyo_outbox (key text PRIMARY KEY, path text, body jsonb)");
    await sql.query("INSERT INTO klaviyo_outbox VALUES ($1, $2, $3) ON CONFLICT DO NOTHING", [key, path, JSON.stringify({ data })]);
  };
}
