// Made-up orders, kept in the same database so that several processes can share them.
import type { Db } from "../../kernel/db.ts";
import { Refused } from "../../kernel/types.ts";
import type { Order, Orders } from "./orders.ts";

export interface FakeOrders extends Orders {
  readonly setup: () => Promise<void>;
  readonly add: (id: string, customer: string, items: Order["items"]) => Promise<void>;
}

export function fakeOrders(db: Db): FakeOrders {
  return {
    async setup() {
      await db.query("CREATE TABLE IF NOT EXISTS shop_order (id text PRIMARY KEY, customer text, items jsonb)");
      await db.query("CREATE TABLE IF NOT EXISTS shop_refund (ref text PRIMARY KEY, shop_order text, amount numeric)");
      await db.query("CREATE TABLE IF NOT EXISTS shop_again (ref text PRIMARY KEY, shop_order text, sku text)");
    },
    async add(id, customer, items) {
      await db.query("INSERT INTO shop_order VALUES ($1, $2, $3)", [id, customer, JSON.stringify(items)]);
    },
    async of(customer) {
      const rows = await db.query(
        `SELECT o.*, (SELECT coalesce(sum(amount), 0)::float8 FROM shop_refund WHERE shop_order = o.id) AS refunded,
           (SELECT coalesce(jsonb_agg(sku), '[]') FROM shop_again WHERE shop_order = o.id) AS sent_again
         FROM shop_order o WHERE customer = $1 ORDER BY id`, [customer],
      );
      return rows.map((row) => ({
        id: String(row["id"]), customer, items: row["items"] as Order["items"],
        total: (row["items"] as Order["items"]).reduce((all, { price }) => all + price, 0),
        refunded: Number(row["refunded"]), sent_again: row["sent_again"] as string[],
      }));
    },
    async refund(order, amount, ref) {
      await db.tx(async (sql) => {
        const [row] = await sql.query("SELECT items FROM shop_order WHERE id = $1 FOR UPDATE", [order]);
        const [given] = await sql.query("SELECT coalesce(sum(amount), 0)::float8 AS sum, count(*) FILTER (WHERE ref = $2) AS same FROM shop_refund WHERE shop_order = $1", [order, ref]);
        if (Number(given?.["same"]) > 0) return;
        const total = (row?.["items"] as Order["items"]).reduce((all, { price }) => all + price, 0);
        if (Number(given?.["sum"]) + amount > total) throw new Refused("That is more than is left of what they paid.");
        await sql.query("INSERT INTO shop_refund VALUES ($1, $2, $3)", [ref, order, amount]);
      });
    },
    async sendAgain(order, sku, ref) {
      await db.query("INSERT INTO shop_again VALUES ($1, $2, $3) ON CONFLICT DO NOTHING", [ref, order, sku]);
    },
  };
}
