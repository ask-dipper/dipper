// What each address needs before its page can draw: the page's code, and the questions it asks
// first. The page itself asks only once the web app's code has arrived and the session is known,
// so vite.config.ts puts `startPage` in the head of index.html, and the browser fetches both while
// that code still downloads. early-reads.ts hands each answer to the page's own request for it.
//
// Leaving a page out, or a read, only makes it slower. A read listed here must be one the page
// always asks, with the same input, and never a write.

import type { EarlyRead } from "./early-reads.ts";

type Input = Readonly<Record<string, unknown>>;

export interface PageStart {
  /** The addresses that open it, as routes.tsx has them. */
  readonly paths: readonly string[];
  /** The page's module in pages/. Home's comes with the web app. A build makes it file names. */
  readonly code: readonly string[];
  /** Each command and its input, where ":id" is that part of the address. */
  readonly reads: readonly (readonly [command: string, input: Input])[];
}

/** A phone, which is told to use a bigger screen. One turned sideways still is a phone. */
export const PHONE = /iPhone|iPod|Windows Phone|Android.*Mobile/i;

const CALENDAR = ["calendar.get", {}] as const;
const THEME = ["theme.get", {}] as const;
/** Whether the workspace can keep notes, which What Dipper knows asks before it reads any. */
const KEEPS_NOTES = ["subject.resolve", { kind: "workspace", name: "workspace" }] as const;

export const PAGE_STARTS: readonly PageStart[] = [
  {
    paths: ["/"],
    code: [],
    reads: [
      ["home.layout.get", {}],
      ["home.metric.list", {}],
      ["home.attention.list", {}],
      ["home.steps.get", {}],
      ["app.list", {}],
      ["hub.list", {}],
      CALENDAR,
    ],
  },
  {
    paths: ["/apps"],
    code: ["apps/apps-with-menus.tsx"],
    reads: [["app.list", {}], ["hub.list", {}], CALENDAR],
  },
  { paths: ["/new"], code: ["new-app/new-app.tsx"], reads: [] },
  {
    paths: ["/new/:template"],
    code: ["new-app/template-page.tsx"],
    reads: [["app.template.list", {}]],
  },
  {
    paths: ["/apps/:id"],
    code: ["app/opened-app.tsx"],
    reads: [["app.get", { app: ":id" }], THEME, CALENDAR],
  },
  {
    paths: ["/hubs/:hub", "/hubs/:hub/:app"],
    code: ["hub/opened-hub.tsx"],
    reads: [["hub.get", { hub: ":hub" }], THEME, CALENDAR],
  },
  {
    paths: ["/inbox", "/inbox/:id"],
    code: ["inbox/inbox.tsx"],
    reads: [["inbox.list", { view: "all" }], CALENDAR],
  },
  {
    paths: ["/metrics"],
    code: ["metrics/metrics.tsx"],
    reads: [
      ["metric.list", { include_unlisted: true }],
      ["term.list", {}],
    ],
  },
  {
    paths: ["/data/models", "/data/models/:model", "/data/staging", "/data/staging/:model"],
    code: ["data/data-models.tsx"],
    reads: [["cube.list", {}]],
  },
  {
    paths: ["/data/raw", "/data/raw/:load", "/data/raw/:load/:table"],
    code: ["data/data-raw.tsx"],
    reads: [["load.list", {}]],
  },
  { paths: ["/data", "/data/:cube"], code: ["data/data.tsx"], reads: [["cube.list", {}]] },
  {
    paths: ["/data-health"],
    code: ["data-health/data-health.tsx"],
    reads: [["load.list", {}], CALENDAR],
  },
  {
    paths: ["/routines"],
    code: ["routines/routines.tsx"],
    reads: [["routine.list", {}], CALENDAR],
  },
  {
    paths: ["/routines/:id"],
    code: ["routines/routine-page.tsx"],
    reads: [["routine.get", { id: ":id" }], ["routine.runs", { id: ":id" }], CALENDAR],
  },
  {
    paths: ["/knowledge"],
    code: ["knowledge/knowledge.tsx"],
    reads: [KEEPS_NOTES, ["context.search", {}], ["context.always", {}], CALENDAR],
  },
  {
    paths: ["/knowledge/you"],
    code: ["knowledge/knowledge.tsx"],
    reads: [KEEPS_NOTES, CALENDAR],
  },
  { paths: ["/help"], code: ["help/help.tsx"], reads: [["home.steps.get", {}]] },
  { paths: ["/settings", "/settings/:section"], code: ["settings/settings.tsx"], reads: [] },
];

/** What the top bar and search ask on every page (shell/). */
export const SHELL_READS: PageStart["reads"] = [
  ["inbox.list", { countOnly: true }],
  ["pin.list", {}],
  ["app.recent", {}],
];

/**
 * Fetches what the page at this address starts with. index.html holds this function's own text, so
 * it can use nothing from outside itself.
 */
export function startPage(
  starts: readonly PageStart[],
  shell: PageStart["reads"],
  phone: RegExp,
  ask: Window["fetch"],
): void {
  // Opening an app counts as a visit, which a phone's page never gets to. A browser that Dipper
  // itself opens to draw a picture reads the app in its own way.
  if (phone.test(navigator.userAgent) || /[?&](?:summary|custom)Ca/.test(location.search)) {
    return;
  }
  const split = (path: string): string[] => path.split("/").filter((part) => part !== "");
  let here: readonly string[];
  try {
    here = split(location.pathname).map((part) => decodeURIComponent(part));
  } catch {
    // A stray "%" in the address, which matches no page.
    return;
  }
  const opens = (parts: readonly string[]): boolean =>
    parts.length === here.length &&
    parts.every((part, index) => part.startsWith(":") || part === here[index]);
  const [match] = starts.flatMap(({ paths, ...start }) =>
    paths.map(split).flatMap((parts) => (opens(parts) ? [{ ...start, parts }] : [])),
  );
  if (match === undefined) {
    return;
  }
  const { code, reads, parts } = match;
  /** The input as JSON, with each part of the address it names in place. */
  const bodyOf = (input: object): string =>
    JSON.stringify(input, (_key, value: unknown) =>
      typeof value === "string" ? (here[parts.indexOf(value)] ?? value) : value,
    );
  const answers = new Map<string, EarlyRead>();
  for (const [command, input] of [...reads, ...shell]) {
    const path = `/api/commands/${command}`;
    const body = bodyOf(input);
    const headers = { "content-type": "application/json" };
    const controller = new AbortController();
    const answer = ask(path, { method: "POST", headers, body, signal: controller.signal });
    // The page's own request reports a failure.
    answer.catch(() => undefined);
    answers.set(`${path} ${body}`, { answer, controller });
  }
  globalThis.dipperReads = answers;
  for (const file of code) {
    const link = document.createElement("link");
    link.crossOrigin = "";
    link.href = file;
    if (file.endsWith(".css")) {
      link.rel = "preload";
      link.as = "style";
    } else {
      link.rel = "modulepreload";
    }
    document.head.append(link);
  }
}

/** The script for index.html, with the files `code` finds for each page's modules. */
export function pageStartScript(code: (modules: readonly string[]) => readonly string[]): string {
  const starts = PAGE_STARTS.map((start) => ({ ...start, code: code(start.code) }));
  const args = [JSON.stringify(starts), JSON.stringify(SHELL_READS), String(PHONE), "fetch"];
  return `(${String(startPage)})(${args.join(", ")});`;
}
