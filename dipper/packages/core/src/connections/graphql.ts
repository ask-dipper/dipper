// What a request asks a GraphQL API to do (concept/connections.md#what-a-reading-key-can-do). Such an
// API may read the same fields from the address as from the body, and some take the address's first.
import { fieldsOf, parsedJson } from "../json.ts";

type Fields = ReadonlyMap<string, unknown>;

/** Names an API gives a query it keeps, sent in place of the query's text. */
const KEPT_QUERY =
  /^(?:id|hash|sha256hash|(?:query|doc|document|operation|persisted_?query)_?(?:id|hash))$/iu;
const GRAPHQL_PATH = /graphql|gql/iu;

/** The field's values, in any case, since some servers read the names of parameters so. */
const named = (fields: Iterable<readonly [string, unknown]>, name: string): unknown[] =>
  [...fields].flatMap(([key, value]) => (key.toLowerCase() === name ? [value] : []));

const itemsOf = (json: unknown): Fields[] =>
  Array.isArray(json) ? json.flatMap(itemsOf) : [fieldsOf(json)];

/** Whether the body has a mutation. It goes to a path listed for reading, so the word is enough. */
const bodyMutates = (items: readonly Fields[]): boolean =>
  items.some((fields) =>
    named(fields, "query").some((text) => typeof text === "string" && /\bmutation\b/u.test(text)),
  );

/**
 * Whether the address has a mutation, which always has a brace. Any GET comes here, and a search
 * for the word alone is no mutation.
 */
const addressMutates = (at: URL): boolean =>
  named(at.searchParams, "query").some(
    (text) => typeof text === "string" && /\bmutation\b[^]*\{/u.test(text),
  );

/** Whether the fields name a query the API keeps, and don't say what the query is. */
function namesKeptQuery(entries: Iterable<readonly [string, unknown]>, at: URL): boolean {
  const fields = [...entries];
  if (named(fields, "query").some((text) => typeof text === "string" && text.includes("{"))) {
    return false;
  }
  // In an address, extensions is JSON as text.
  const extended = named(fields, "extensions").some((value) =>
    fieldsOf(typeof value === "string" ? parsedJson(value) : value).has("persistedQuery"),
  );
  return (
    extended || (GRAPHQL_PATH.test(at.pathname) && fields.some(([name]) => KEPT_QUERY.test(name)))
  );
}

/** Why a request to a GraphQL API could make a change, or undefined when nothing says it could. */
export function graphqlProblem(at: URL, json: unknown): string | undefined {
  const items = itemsOf(json);
  if (addressMutates(at) || bodyMutates(items)) {
    return "only reads, so it can't send a GraphQL mutation";
  }
  return [at.searchParams, ...items].some((fields) => namesKeptQuery(fields, at))
    ? "only reads, and Dipper can't tell what a saved GraphQL query does from its ID. Send the query's text instead"
    : undefined;
}
