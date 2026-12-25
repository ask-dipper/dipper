// Where orders are kept: in the stack's Postgres, or in memory where there is no database. An order
// is a business record, so nothing deletes one.
import Type from "typebox";
import { rowsOf, type Sql } from "../db/sql.ts";
import { Order } from "./schema.ts";

export interface OrderStore {
  readonly get: (id: string) => Promise<Order | undefined>;
  /** The newest first, of one product or of all. */
  readonly list: (sku?: string) => Promise<readonly Order[]>;
  /**
   * Keeps the order. False, having kept nothing, unless its revision is the one after what is
   * there, so a change that was made meanwhile is never lost.
   */
  readonly save: (order: Order) => Promise<boolean>;
}

const newestFirst = (orders: readonly Order[]): Order[] =>
  orders.toSorted(
    (a, b) => b.suggested.at.localeCompare(a.suggested.at) || a.id.localeCompare(b.id),
  );

export function memoryOrders(): OrderStore {
  const orders = new Map<string, Order>();
  return {
    get: async (id) => Promise.resolve(structuredClone(orders.get(id))),
    list: async (sku) =>
      Promise.resolve(
        structuredClone(
          newestFirst([...orders.values()].filter((each) => sku === undefined || each.sku === sku)),
        ),
      ),
    save: async (order) => {
      const next = (orders.get(order.id)?.revision ?? 0) + 1;
      if (order.revision === next) {
        orders.set(order.id, structuredClone(order));
      }
      return Promise.resolve(order.revision === next);
    },
  };
}

const Row = Type.Object({ body: Order });
const ADD = `INSERT INTO stock_order (id, sku, revision, body, suggested_at)
  VALUES ($1, $2, $3, $4::jsonb, $5) ON CONFLICT (id) DO NOTHING RETURNING id`;
const PUT = `UPDATE stock_order SET revision = $2, body = $3::jsonb
  WHERE id = $1 AND revision = $2 - 1 RETURNING id`;
const LIST = `SELECT body FROM stock_order WHERE $1::text IS NULL OR sku = $1
  ORDER BY suggested_at DESC, id`;

export function sqlOrders(sql: Sql): OrderStore {
  const read = async (text: string, values: readonly unknown[]): Promise<Order[]> =>
    rowsOf(Row, (await sql.query(text, values)).rows).map(({ body }) => body);
  return {
    get: async (id) => (await read("SELECT body FROM stock_order WHERE id = $1", [id])).at(0),
    list: async (sku) => read(LIST, [sku ?? null]),
    save: async (order) => {
      const { id, sku, revision, suggested } = order;
      const body = JSON.stringify(order);
      const { rows } = await (revision === 1
        ? sql.query(ADD, [id, sku, revision, body, suggested.at])
        : sql.query(PUT, [id, revision, body]));
      return rows.length > 0;
    },
  };
}
