// One process that answers customers. It is killed at any moment, without warning.
import { gullible } from "../business/support/fake.ts";
import { tasksFor } from "../business/support/world.ts";
import { server } from "../kernel/db.ts";
import { kernel, work } from "../kernel/kernel.ts";
import { rules } from "../layers/rules.ts";

const db = server(process.env["DATABASE_URL"] ?? "");
/** As slow as a quick AI, more or less. */
const { tasks } = tasksFor(db, async (asked) => { await new Promise((go) => setTimeout(go, 40)); return gullible(asked); });
const k = await kernel(db, tasks, { leaseMs: 1500, rules });
await work(k, { signal: new AbortController().signal, lanes: 8, everyMs: 30, onError: (error) => { void db.query("INSERT INTO trouble VALUES ($1)", [String(error)]).catch(() => undefined); } });
