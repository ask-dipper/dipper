// What query.run takes: a query, and whether it may take longer than usual.
import Type, { type Static } from "typebox";
import { QueryInput, QueryToolInput } from "../cube/schema.ts";
import { pastLimit } from "../past-limit.ts";
import { strict } from "../strict.ts";

const longer = {
  pastLimit: pastLimit(
    "2 minutes for the query, and 30 seconds for its sql. Each may then take up to 10 minutes",
  ),
};

export const QueryRunInput = Type.Object({ ...QueryInput.properties, ...longer }, strict);
export type QueryRunInput = Static<typeof QueryRunInput>;

/** The same as the in-app agent's query tool declares it. */
export const QueryRunToolInput = Type.Object({ ...QueryToolInput.properties, ...longer }, strict);
