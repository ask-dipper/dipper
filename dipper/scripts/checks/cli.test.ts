import { expect, test } from "bun:test";
import { answers, browserProblems } from "./cli/browser.ts";
import { changeProblems, readProblems } from "./cli/changes.ts";
import { drawingProblems } from "./cli/drawing.ts";
import {
  compareExceptions,
  parseExceptions,
  tightenedExceptions,
  type Found,
} from "./cli/exceptions.ts";
import { refusalProblems, sendsAway } from "./cli/refusals.ts";
import { mountedRoutes, routeProblems } from "./cli/routes.ts";
import { keysListed, settingProblems, settingsRead } from "./cli/settings.ts";
import { treeOf, type Tree } from "./cli/tree.ts";
import { commandProblems } from "./cli.ts";

/** A made-up Dipper, small enough to read: two stores, a command, and the function under it. */
const SMALL: Readonly<Record<string, string>> = {
  "packages/core/src/store-types.ts": `
    export interface PinStore {
      readonly pin: (app: string) => Promise<void>;
      readonly list: () => Promise<string[]>;
    }
    export interface CommandStores { readonly pins: PinStore }
    export interface OpenStores extends CommandStores { readonly rollUp: () => Promise<void> }`,
  "packages/core/src/command.ts": `
    import type { CommandStores } from "./store-types.ts";
    export interface Context extends Partial<CommandStores> {
      readonly repoDir: string;
      readonly publish?: (app: string) => Promise<void>;
    }
    import type { Command as CommandOver } from "./kernel/command.ts";
    export type Command = CommandOver<Context>;
    export function defineCommand(command: Command): Command { return command; }`,
  "packages/core/src/kernel/command.ts": `
    export interface Command<C> {
      readonly name: string;
      readonly execute: (input: unknown, context: C) => Promise<unknown>;
    }`,
  "packages/core/src/pins.ts": `
    import { writeFile } from "node:fs/promises";
    import { defineCommand, type Context } from "./command.ts";
    async function keep({ pins }: Context) { await pins?.pin("sales"); }
    export async function tidyPins(context: Context) { await keep(context); }
    export async function saveApp(file: string) { await writeFile(file, ""); }
    export const pinAdd = defineCommand({ name: "pin.add", execute: async (_, context) => keep(context) });
    export const commands = [pinAdd];
    export async function runCommand(name: string, context: Context) {
      return commands.find((each) => each.name === name)?.execute({}, context);
    }`,
  "packages/core/src/index.ts": `
    export type { Command, Context } from "./command.ts";
    export type { OpenStores, PinStore } from "./store-types.ts";
    export { commands, runCommand, saveApp, tidyPins } from "./pins.ts";
    export { total } from "./math.ts";`,
  "packages/core/src/math.ts": `
    import Type from "typebox";
    export const Reply = Type.Object({});
    const sum = (values: number[]) => values.length;
    export const total = (values: number[]) => sum(values);
    export const average = (values: number[]) => total(values) / 2;`,
  "packages/core/src/browser.ts": `export { average, Reply, total } from "./math.ts";`,
  "packages/contracts/src/index.ts": "export const GAP = 16;",
};

const smallTree = (changes: Readonly<Record<string, string>> = {}): Tree =>
  treeOf(new Map(Object.entries({ ...SMALL, ...changes })));

const names = (problems: ReadonlyMap<string, string>): string[] => [...problems.keys()];

test("A command the CLI doesn't offer in every way it connects is a problem.", () => {
  const all = [{ name: "pin.add" }, { name: "token.create" }];
  expect(names(commandProblems(all, [all, all]))).toEqual([]);
  expect(names(commandProblems(all, [all, [{ name: "pin.add" }]]))).toEqual(["token.create"]);
});

test("Every address the server mounts is listed with commands there are, and none is left over.", () => {
  const mounted = mountedRoutes(
    smallTree({
      "packages/server/src/server.ts": `
        const KNOWN = "/known";
        router.get("/api/pins", list);
        router.post(["/api/pins", "/api/pin"], add);
        app.use("/docs", pages);
        app.use(limits);
        app.get(/^\\/assets\\/x$/u, pages);
        router.get(KNOWN, list);
        router.put(base + "/hidden", add);
        app.use(\`\${base}/more\`, add);
        fields.get("title");`,
    }),
  );
  const at = mounted.map((each) => each.at);
  expect(at).toEqual([
    "GET /api/pins",
    "POST /api/pins",
    "POST /api/pin",
    "USE /docs",
    String.raw`GET /^\/assets\/x$/u`,
    "GET /known",
    'PUT base + "/hidden"',
    "USE `${base}/more`",
  ]);

  const table = Object.fromEntries(at.map((each) => [each, { runs: "any" } as const]));
  const commands = new Set(["pin.list"]);
  expect(names(routeProblems(mounted, table, commands))).toEqual([]);
  expect(names(routeProblems(mounted, { ...table, "POST /api/pin": undefined }, commands))).toEqual(
    ["POST /api/pin"],
  );
  const wrong = {
    ...table,
    "GET /api/pins": { runs: ["pin.list"] },
    "POST /api/pins": { runs: ["pin.add"] },
    "POST /api/pin": { runs: [] },
    "GET /gone": { why: "It was here." },
  };
  expect([...routeProblems(mounted, wrong, commands).values()]).toEqual([
    "POST /api/pins is listed as running pin.add, which isn't a command.",
    "POST /api/pin is listed as running a command, but names none.",
    "packages/server/src/routes.ts lists GET /gone, which the server doesn't have.",
  ]);
});

const ROUTES = [
  "POST /api/commands/:name",
  "GET /api/chats/:id",
  "PATCH /api/chats/:id",
  "GET /api/chats/:id/events",
  "ALL /api/auth/{*rest}",
  "GET /{*path}",
];

test("The page calls the network only through api.ts, at addresses the table lists.", () => {
  const client = "packages/ui/src/client";
  const problems = browserProblems(
    treeOf(
      new Map([
        [
          `${client}/api.ts`,
          `const post = (name: string) => fetch(\`/api/commands/\${name}\`);
           const sign = (path: string) => fetch("/api/auth/" + path);
           export { callRoute } from "./other.ts";`,
        ],
        [
          `${client}/chat/chat-api.ts`,
          `const path = (id: string, rest = "") => \`/api/chats/\${encodeURIComponent(id)}\${rest}\`;
           callRoute(path(id), "PATCH", { speed });
           callRoute(path(id), "DELETE");
           watchRoute(path(id, "/events"), watcher);
           callRoute(path(id, \`/pins/\${pin}\`), "GET");`,
        ],
        [
          `${client}/home.tsx`,
          `import { callRoute } from "./api.ts";
           const fetch = () => 1;
           fetch();
           cache.fetch();
           new EventSource("/api/chats/1/events?all=1");
           window.fetch("/api/report");`,
        ],
      ]),
    ),
    ROUTES,
  );
  expect(names(problems)).toEqual([
    `${client}/chat/chat-api.ts DELETE /api/chats/*`,
    `${client}/chat/chat-api.ts GET /api/chats/*/pins/*`,
    `${client}/home.tsx EventSource`,
    `${client}/home.tsx fetch`,
    `${client}/home.tsx ANY /api/report`,
  ]);
});

test("A route answers only its own addresses, and the page's own files answer none of the API's.", () => {
  expect(answers("GET /api/chats/:id", { path: "/api/chats/*" })).toBe(true);
  expect(answers("GET /api/chats/:id", { path: "/api/chats/*", method: "POST" })).toBe(false);
  expect(answers("GET /api/chats/new", { path: "/api/chats/*" })).toBe(false);
  expect(answers("ALL /mcp{/*rest}", { path: "/mcp" })).toBe(true);
  expect(answers("ALL /mcp{/*rest}", { path: "/mcp/healthz", method: "GET" })).toBe(true);
  expect(answers("GET /{*path}", { path: "/api/report" })).toBe(false);
  expect(answers("USE /api", { path: "/api" })).toBe(false);
});

test("The server, the agent, and the MCP server change nothing outside a command.", () => {
  const problems = changeProblems(
    smallTree({
      "packages/server/src/good.ts": `
        import { commands, runCommand, type Context } from "@dipper/core";
        export const good = async (context: Context) => {
          await context.pins?.list();
          commands.map(({ name }) => name);
          await runCommand("pin.add", context);
        };`,
      "packages/server/src/bad.ts": `
        import { commands, saveApp, tidyPins, type Context } from "@dipper/core";
        export const bad = async (context: Context) => {
          await context.pins?.pin("sales");
          await tidyPins(context);
          await saveApp("app.yaml");
          await commands[0]?.execute({}, context);
        };`,
      "packages/agent/src/taken.ts": `
        import { rm as remove } from "node:fs/promises";
        import type { PinStore } from "@dipper/core";
        export const taken = async ({ pin: keep }: PinStore) => { await keep("x"); await remove("y"); };`,
      "packages/server/src/direct.ts": `
        import * as fs from "node:fs";
        import files from "node:fs/promises";
        import type { Context, OpenStores } from "@dipper/core";
        export const direct = async (stores: OpenStores, context: Context) => {
          setInterval(stores.rollUp, 1000);
          await context.publish?.("sales");
          await files.readFile("x");
          await files.writeFile("x", "");
          await fs.promises.rm("x");
        };`,
    }),
  );
  expect(names(problems)).toEqual([
    "packages/server/src/bad.ts PinStore.pin",
    "packages/server/src/bad.ts Command.execute",
    "packages/server/src/bad.ts tidyPins",
    "packages/server/src/bad.ts saveApp",
    "packages/agent/src/taken.ts PinStore.pin",
    "packages/agent/src/taken.ts node:fs rm",
    "packages/server/src/direct.ts OpenStores.rollUp",
    "packages/server/src/direct.ts Context.publish",
    "packages/server/src/direct.ts node:fs writeFile",
    "packages/server/src/direct.ts node:fs rm",
  ]);
  expect(problems.get("packages/server/src/bad.ts tidyPins")).toContain(
    "tidyPins > keep > PinStore.pin",
  );
});

test("A member listed as only reading is one a store or a port has.", () => {
  const stale = names(readProblems(smallTree()));
  expect(stale).toContain("AlertStore.list");
  expect(stale).not.toContain("PinStore.list");
});

test("What core and contracts give the browser is used behind a command too.", () => {
  const server = {
    "packages/server/src/main.ts": `import { total } from "@dipper/core"; total([1]);`,
  };
  expect(names(drawingProblems(smallTree(server)))).toEqual(["average", "GAP"]);
  const both = {
    ...server,
    "packages/cli/src/main.ts": `import { GAP } from "@dipper/contracts"; GAP;`,
  };
  expect(names(drawingProblems(smallTree(both)))).toEqual(["average"]);
});

test("Each value the settings files' schemas hold needs a command that lists it.", () => {
  const read = settingsRead(
    smallTree({
      "packages/core/src/context.ts": `
        import Type from "typebox";
        import { parseYaml } from "./parse.ts";
        const FILE = "dipper.config.yaml";
        const Skills = Type.Object({ off: Type.Array(Type.String()) });
        const File = Type.Object({
          theme: Type.Optional(Type.String()),
          skills: Type.Optional(Skills),
          usage: Type.Optional(Type.Object({ ceiling: Type.Number() }, { description: "x" })),
        });
        parseYaml(File, text, FILE);
        parseYaml(Type.Object({ people: Type.String() }), text, "access.yaml");`,
    }),
  );
  expect(read).toEqual(["skills.off", "theme", "usage.ceiling"]);
  const listed = keysListed({ settings: [{ key: "theme" }, { key: "skills.off" }, {}] });
  expect(names(settingProblems(read, new Set(listed)))).toEqual(["usage.ceiling"]);
  expect(() => settingsRead(smallTree())).toThrow("no schema");
});

test("Core's words name a command, never a file to edit or the web app to open.", () => {
  const away = [
    "Add the metric in the model by hand.",
    "It uses Jinja, so it is edited in the client repo.",
    "Only someone signed in to Dipper's web app can see tokens.",
  ];
  const fine = [
    "The cube file in the client repo that holds it.",
    "Changes a view, written by hand or made in Dipper.",
    "The load runs by hand.",
    "Never tell anyone to edit client.yaml by hand.",
    "This needs Dipper's running web server.",
    "Sign in to Dipper's web app and enter the key, or set it from the CLI.",
  ];
  expect(away.flatMap(sendsAway)).toEqual(away);
  expect(fine.flatMap(sendsAway)).toEqual([]);
  const file = "packages/core/src/refuse.ts";
  const text = "failure(`${name} is odd. Add the metric in the model by hand.`);";
  expect(names(refusalProblems(smallTree({ [file]: text })))).toEqual([`${file} ${away[0] ?? ""}`]);
});

const NONE: Found = {
  commands: new Map(),
  routes: new Map(),
  browser: new Map(),
  changes: new Map(),
  drawing: new Map(),
  settings: new Map(),
  refusals: new Map(),
};

test("An exception covers its own problem alone, and one nothing needs is dropped, never added.", () => {
  const found = {
    ...NONE,
    commands: new Map([
      ["a.b", "a.b is missing."],
      ["c.d", "c.d is missing."],
    ]),
  };
  const exceptions = parseExceptions({
    commands: { "a.b": "server: offers it soon." },
    drawing: { GAP: "stays: a gap on the page." },
  });
  expect(compareExceptions(found, exceptions)).toEqual([
    "c.d is missing. Only the user adds an exception to cli-exceptions.json.",
    "cli-exceptions.json no longer needs drawing: GAP. Run `pnpm fix`.",
  ]);
  expect(tightenedExceptions(found, exceptions)).toEqual({
    commands: { "a.b": "server: offers it soon." },
  });
});

test("An exception needs a written reason and a rule there is.", () => {
  expect(() => parseExceptions({ commands: { "a.b": "" } })).toThrow("needs a written reason");
  expect(() => parseExceptions({ other: {} })).toThrow("names other");
  expect(() => parseExceptions([])).toThrow("must hold an object");
});
