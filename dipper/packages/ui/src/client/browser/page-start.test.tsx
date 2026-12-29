// The script in the page's head asks for what the page at each address reads first. The page then
// takes those answers, so nothing is asked twice, and opening an app counts as one visit.
import { render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from "bun:test";
import { desktopApi } from "../../../stories/sample-desktop.ts";
import { Root } from "../main.tsx";
import { takeEarlyRead } from "./early-reads.ts";
import { PAGE_STARTS, PHONE, SHELL_READS, startPage } from "./page-start.ts";

const DEVELOPER = {
  current: "dev@acme.com",
  signedIn: true,
  picked: false,
  admin: true,
  role: "developer",
  fluency: "plain",
  groups: [],
  admins: [],
  people: [],
  methods: [],
};

const HOME = "/api/commands/home.layout.get";

/** Every page but Home, which draws from its layout, asks what it does whatever is refused. */
async function answer(path: string): Promise<object> {
  if (path === "/api/session") {
    return DEVELOPER;
  }
  return path === HOME
    ? { ok: true, result: await desktopApi().getHomeLayout() }
    : { ok: false, error: { code: "not_found", message: "Nothing here." } };
}

let asked: string[];

/** The server, for the script in the head and for the page. */
const server = Object.assign(
  async (path: unknown, init?: { readonly body?: unknown }) => {
    const [, command] = /^\/api\/commands\/(.+)/.exec(String(path)) ?? [];
    if (command !== undefined) {
      asked.push(`${command} ${String(init?.body)}`);
    }
    return Response.json(await answer(String(path)));
  },
  { preconnect: () => undefined },
);

/** Runs the head's script at the address, asking what the shell asks too unless told not to. */
function start(path: string, { shell = SHELL_READS, phone = PHONE } = {}): void {
  window.history.replaceState(null, "", path);
  startPage(PAGE_STARTS, shell, phone, server);
}

/** What the script asked for that the page, once drawn, never does. */
async function leftOver(): Promise<string[]> {
  render(<Root />);
  const left = () => [...(globalThis.dipperReads?.keys() ?? [])];
  await waitFor(() => {
    if (left().length > 0) {
      throw new Error("Some answers are left.");
    }
  }).catch(() => undefined);
  return left();
}

beforeEach(() => {
  asked = [];
  spyOn(globalThis, "fetch").mockImplementation(server);
});

afterEach(() => {
  mock.restore();
  globalThis.dipperReads = undefined;
  document.head.replaceChildren();
});

describe("what a page starts with", () => {
  // First, as the pins are read once for all pages.
  it("is what the top bar and search ask on every page", async () => {
    start("/settings");
    expect(asked).toHaveLength(SHELL_READS.length);
    expect(await leftOver()).toEqual([]);
  });

  it.each(PAGE_STARTS.flatMap(({ paths }) => paths).map((path) => path.replaceAll(":", "a-")))(
    "is what %s asks for itself",
    async (path) => {
      start(path, { shell: [] });
      expect(await leftOver()).toEqual([]);
    },
  );

  it("names the parts of the address in the reads, decoded", () => {
    start("/apps/weekly%20sales/");
    expect(asked[0]).toBe('app.get {"app":"weekly sales"}');
  });

  it("is the page's code too, with its styles", () => {
    window.history.replaceState(null, "", "/x");
    startPage(
      [{ paths: ["/x"], code: ["/assets/x.js", "/assets/x.css"], reads: [] }],
      [],
      PHONE,
      server,
    );
    const links = [...document.head.querySelectorAll("link")];
    expect(links.map(({ rel, href }) => [rel, new URL(href).pathname])).toEqual([
      ["modulepreload", "/assets/x.js"],
      ["preload", "/assets/x.css"],
    ]);
  });

  it.each(["/connect", "/apps/%", "/nowhere", "/apps/sales?customCapture=draft"])(
    "is nothing at %s",
    (path) => {
      start(path);
      expect(asked).toEqual([]);
    },
  );

  it("is nothing on a phone, which never opens the page", () => {
    start("/apps/sales", { phone: /./ });
    expect(asked).toEqual([]);
  });
});

describe("an early answer", () => {
  it("is given once, to the same command with the same input", () => {
    start("/data");
    expect(takeEarlyRead("/api/commands/cube.list", '{"all":true}')).toBeUndefined();
    expect(takeEarlyRead("/api/commands/cube.list", "{}")?.answer).toBeInstanceOf(Promise);
    expect(takeEarlyRead("/api/commands/cube.list", "{}")).toBeUndefined();
  });
});
