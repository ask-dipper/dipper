// A database that takes a query and never answers, as when the network to it goes quiet, or that
// drops the connection.
import { createServer, type AddressInfo, type Socket } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import { afterEach, expect, it, spyOn } from "bun:test";
import { Client } from "pg";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import { sqlUsage } from "../usage/sql.ts";
import { postgres } from "./postgres.ts";

/** What Postgres sends once someone has signed in: they may, and it is ready for a query. */
const SIGNED_IN = Buffer.from([82, 0, 0, 0, 8, 0, 0, 0, 0, 90, 0, 0, 0, 5, 73]);

const closing: (() => void)[] = [];

afterEach(() => {
  for (const close of closing.splice(0)) {
    close();
  }
});

/**
 * The address of a Postgres that lets anyone in. `reply` answers each simple query or parse by its
 * text, and undefined drops the connection.
 */
async function serving(reply: (text: string) => Buffer | undefined): Promise<string> {
  const sockets = new Set<Socket>();
  const server = createServer((socket) => {
    sockets.add(socket);
    socket.on("error", () => undefined);
    socket.once("data", () => {
      socket.write(SIGNED_IN);
      socket.on("data", (sent) => {
        const text = /(?:SELECT \d|drop|BEGIN|COMMIT|ROLLBACK)/u.exec(sent.toString("latin1"))?.[0];
        const answer = text === undefined ? Buffer.of() : reply(text);
        if (answer === undefined) {
          socket.destroy();
        } else {
          socket.write(answer);
        }
      });
    });
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  closing.push(() => {
    for (const socket of sockets) {
      socket.destroy();
    }
    server.close();
  });
  const address: AddressInfo | string | null = server.address();
  const port = typeof address === "object" && address !== null ? address.port : 0;
  return `postgres://dipper@127.0.0.1:${String(port)}/dipper`;
}

/** The address of a Postgres that lets anyone in and answers no query. */
const silentPostgres = async (asked: string[] = []): Promise<string> =>
  serving((text) => {
    asked.push(text);
    return Buffer.of();
  });

it("gives up on a query with a time limit, and can still close", async () => {
  const asked: string[] = [];
  const sql = postgres(await silentPostgres(asked), () => undefined, 1);
  const error = await rejectionOf(sql.query("SELECT 1", [], { timeoutMs: 50 }));
  expect(error.message).toBe("Query read timeout");
  // The one connection is free for the next query, which would otherwise wait for it forever.
  await rejectionOf(sql.query("SELECT 2", [], { timeoutMs: 50 }));
  // On a connection of its own: the first still waits for its answer.
  expect(asked).toEqual(["SELECT 1", "SELECT 2"]);
  await sql.close();
});

it("counts the wait for a free connection, and sends nothing after it", async () => {
  const sql = postgres(await silentPostgres(), () => undefined, 1);
  const holding = rejectionOf(sql.query("SELECT 1", [], { timeoutMs: 400 }));
  const asked = performance.now();
  const error = await rejectionOf(sql.query("SELECT 2", [], { timeoutMs: 50 }));
  expect(error.message).toBe("No connection was free in time");
  expect(performance.now() - asked).toBeLessThan(300);
  await holding;
  await sql.close();
});

/** A Postgres that answers every query, but drops the connection on one that says `drop`. */
async function droppingPostgres(asked: string[] = []): Promise<string> {
  const message = (type: string, body: Buffer) => {
    const size = Buffer.alloc(4);
    size.writeInt32BE(body.length + 4);
    return Buffer.concat([Buffer.from(type), size, body]);
  };
  const done = [message("C", Buffer.from("SELECT 0\0")), message("Z", Buffer.from("I"))];
  return serving((text) => {
    asked.push(text);
    return text.includes("drop") ? undefined : Buffer.concat(done);
  });
}

/** Errors that nothing caught while the work ran, which would have stopped the process. */
async function uncaughtIn(work: () => Promise<void>): Promise<unknown[]> {
  const uncaught: unknown[] = [];
  const keep = (error: unknown) => uncaught.push(error);
  process.on("uncaughtException", keep);
  try {
    await work();
    await delay(50);
  } finally {
    process.off("uncaughtException", keep);
  }
  return uncaught;
}

it("rejects once when the connection drops during a query or a transaction, and goes on", async () => {
  const reported: unknown[] = [];
  const sql = postgres(await droppingPostgres(), (error) => reported.push(error), 1);
  const uncaught = await uncaughtIn(async () => {
    const timed = await rejectionOf(sql.query("drop", [], { timeoutMs: 1000 }));
    expect(timed.message).toContain("terminated unexpectedly");
    expect(await sql.query("SELECT 1", [], { timeoutMs: 1000 })).toMatchObject({ rows: [] });
    const broken = await rejectionOf(sql.transaction(async (tx) => tx.query("drop")));
    expect(broken.message).toContain("terminated unexpectedly");
    // Between two queries of a transaction there is no query to reject.
    const between = sql.transaction(async (tx) => {
      closing.splice(0, 1)[0]?.();
      await delay(50);
      await tx.query("SELECT 1");
    });
    await rejectionOf(between);
  });
  expect(uncaught).toEqual([]);
  // Only the rollbacks that failed: the pool never hears of a connection in use.
  expect(reported).toHaveLength(2);
  await sql.close();
});

it("keeps no listener on a connection it gave back", async () => {
  const counts: number[] = [];
  const sql = postgres(await droppingPostgres(), () => undefined, 1);
  const count = spyOn(Client.prototype, "query");
  for (let i = 0; i < 3; i++) {
    await sql.query("SELECT 1", [], { timeoutMs: 1000 });
    await sql.transaction(async (tx) => tx.query("SELECT 1"));
    const used: unknown = count.mock.contexts.at(-1);
    counts.push(used instanceof Client ? used.listenerCount("error") : -1);
  }
  count.mockRestore();
  expect(counts).not.toContain(-1);
  expect(new Set(counts).size).toBe(1);
  await sql.close();
});

it("sends nothing when the time is spent as a connection comes free", async () => {
  const asked: string[] = [];
  const sql = postgres(await droppingPostgres(asked), () => undefined, 1);
  await sql.query("SELECT 1");
  const late = rejectionOf(sql.query("SELECT 2", [], { timeoutMs: 20 }));
  // Nothing else runs meanwhile, so the idle connection arrives before the timer.
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 60);
  expect((await late).message).toBe("No connection was free in time");
  await sql.query("SELECT 3");
  expect(asked).toEqual(["SELECT 1", "SELECT 3"]);
  await sql.close();
});

it("gives a write of usage events a time limit, since the next one and a stop wait for it", async () => {
  const limits: (number | undefined)[] = [];
  const usage = sqlUsage({
    query: async (_text, _values, options) => {
      limits.push(options?.timeoutMs);
      return Promise.resolve({ rows: [] });
    },
    transaction: async () => Promise.reject(new Error("An insert needs no transaction.")),
  });
  await usage.insert([]);
  expect(limits).toEqual([15_000]);
});
