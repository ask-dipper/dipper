// The table of routes, against the routers of a running server. `pnpm check:cli` compares it with
// the code, and this finds an address mounted in a way that check can't read.
import { METHODS, type Server } from "node:http";
import { afterEach, expect, test } from "bun:test";
import { closeServers, startTestServer } from "../test/server-harness.ts";
import { fakeSignIn } from "../test/sign-in-harness.ts";
import { ROUTES } from "./routes.ts";

afterEach(closeServers);

/** A property of a function or an object, or undefined. */
function property(value: unknown, name: string): unknown {
  if (typeof value !== "function" && (typeof value !== "object" || value === null)) {
    return undefined;
  }
  const held: unknown = Reflect.get(value, name);
  return held;
}

const listOf = (value: unknown): unknown[] => (Array.isArray(value) ? value : [value]);

/** A route's methods. One mounted with `all` has every method Node knows. */
function methodsOf(route: unknown): string[] {
  const methods = property(route, "methods");
  const names = Object.keys(typeof methods === "object" && methods !== null ? methods : {});
  return names.length === METHODS.length ? ["ALL"] : names.map((name) => name.toUpperCase());
}

/** Every address in a router and the routers inside it. */
function routesIn(router: unknown): string[] {
  const layers = property(router, "stack");
  return (Array.isArray(layers) ? layers : []).flatMap((layer: unknown) => {
    const route = property(layer, "route");
    return route === undefined
      ? routesIn(property(layer, "handle"))
      : listOf(property(route, "path")).flatMap((path) =>
          methodsOf(route).map((method) => `${method} ${String(path)}`),
        );
  });
}

function mountedBy(server: Server): string[] {
  const [app] = server.listeners("request");
  return routesIn(property(app, "router"));
}

test("Every address a running server answers is in the table of routes.", async () => {
  const listed: readonly string[] = Object.keys(ROUTES);
  for (const options of [{}, { signIn: fakeSignIn() }]) {
    const { server } = await startTestServer(options);
    const mounted = mountedBy(server);
    expect(mounted).toContain("POST /api/commands/:name");
    expect(mounted.length).toBeGreaterThan(25);
    expect(mounted.filter((at) => !listed.includes(at))).toEqual([]);
  }
});
