// A database that takes a query and never answers, as when the network to it goes quiet.
import { createServer, type AddressInfo, type Socket } from "node:net";
import { afterEach, expect, it } from "bun:test";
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

/** The address of a Postgres that lets anyone in and answers no query. */
async function silentPostgres(): Promise<string> {
  const sockets = new Set<Socket>();
  const server = createServer((socket) => {
    sockets.add(socket);
    socket.on("error", () => undefined);
    socket.once("data", () => {
      socket.write(SIGNED_IN);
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

it("gives up on a query with a time limit, and can still close", async () => {
  const sql = postgres(await silentPostgres(), () => undefined, 1);
  const error = await rejectionOf(sql.query("SELECT 1", [], { timeoutMs: 50 }));
  expect(error.message).toBe("Query read timeout");
  // The one connection is free for the next query, which would otherwise wait for it forever.
  await rejectionOf(sql.query("SELECT 2", [], { timeoutMs: 50 }));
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
