// Full screen on a Home window opens the app's page with the window's filters and results.
import { arrange } from "@dipper/core/browser";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it } from "bun:test";
import type { ReactNode } from "react";
import { DESK_NOW, desktopApi, sampleLayout } from "../../../../stories/sample-desktop.ts";
import type { Api } from "../../api.ts";
import { usePathname } from "../../navigation/router.tsx";
import { AppPage } from "../app/app-page.tsx";
import { HubPage } from "../hub/hub-page.tsx";
import { HomePage } from "./home.tsx";

type Read = Parameters<Api["runDataset"]>;

/** Records each dataset read. While `held`, reads wait for `release`. */
function recorded(layout = sampleLayout()) {
  const base = desktopApi({ layout });
  const reads: Read[] = [];
  let waiting: (() => void)[] | undefined;
  const api: Api = {
    ...base,
    runDataset: async (...read) => {
      reads.push(read);
      const held = waiting;
      if (held !== undefined) {
        await new Promise<void>((resolve) => held.push(resolve));
      }
      return base.runDataset(...read);
    },
  };
  return {
    api,
    reads,
    hold: () => {
      waiting = [];
    },
    release: () => {
      waiting?.forEach((go) => {
        go();
      });
      waiting = undefined;
    },
  };
}

function Site({ api }: { readonly api: Api }): ReactNode {
  const [, kind, id = ""] = usePathname().split("/");
  if (kind === "apps") {
    return <AppPage id={id} api={api} />;
  }
  return kind === "hubs" ? (
    <HubPage hub={id} api={api} />
  ) : (
    <HomePage api={api} now={DESK_NOW} name="Maya" />
  );
}

const settled = async (): Promise<void> =>
  act(async () => new Promise((resolve) => setTimeout(resolve, 50)));

async function openWindow(api: Api, name: RegExp | string): Promise<void> {
  render(<Site api={api} />);
  const [shortcut] = await screen.findAllByRole("button", { name });
  if (shortcut === undefined) {
    throw new Error("No shortcut on Home.");
  }
  fireEvent.click(shortcut);
  await waitFor(() => {
    expect(document.querySelector("[data-app]")).not.toBeNull();
  });
}

async function fullScreen(): Promise<void> {
  fireEvent.click(screen.getByRole("button", { name: "Full screen" }));
  await waitFor(() => {
    expect(window.location.pathname).not.toBe("/");
    expect(document.querySelector("main [data-app]")).not.toBeNull();
  });
}

// happy-dom lays nothing out, and Home opens a window only on a stage with some size.
Object.defineProperties(HTMLElement.prototype, {
  clientWidth: { configurable: true, get: () => 1200 },
  clientHeight: { configurable: true, get: () => 800 },
});
beforeEach(() => {
  window.history.replaceState(null, "", "/");
});
// Animations cut off by the page change reject in happy-dom.
const matchMedia = window.matchMedia.bind(window);
window.matchMedia = (query) => matchMedia(query.includes("prefers-reduced-motion") ? "all" : query);

it.each([/^Weekly sales/, /^Sales/])("runs no query again for %s", async (name) => {
  const { api, reads } = recorded();
  await openWindow(api, name);
  await settled();
  const before = reads.length;
  expect(before).toBeGreaterThan(0);
  await fullScreen();
  await settled();
  expect(reads.length).toBe(before);
  expect(screen.getByText("$328,400")).toBeDefined();
});

it("keeps a filter that isn’t the default, and its results", async () => {
  const layout = arrange(sampleLayout(), {
    op: "add",
    item: {
      id: "trend",
      kind: "component",
      app: "weekly-sales",
      component: "rev_trend",
      inputs: { channel: "web" },
    },
    x: 1,
    y: 0,
    w: 3,
    h: 2,
  });
  const { api, reads } = recorded(layout);
  await openWindow(api, "Net revenue over time");
  await settled();
  const before = reads.length;
  await fullScreen();
  await settled();
  expect(new URLSearchParams(window.location.search).get("channel")).toBe("web");
  expect(reads.length).toBe(before);
  expect(reads.every(([, , inputs]) => inputs["channel"] === "web")).toBe(true);
});

it("lets reads still running finish on the page", async () => {
  const { api, reads, hold, release } = recorded();
  hold();
  await openWindow(api, /^Weekly sales/);
  await settled();
  const before = reads.length;
  expect(before).toBeGreaterThan(0);
  await fullScreen();
  await settled();
  expect(reads.length).toBe(before);
  expect(reads.some(([, , , options]) => options?.signal?.aborted === true)).toBe(false);
  expect(screen.queryByText("$328,400")).toBeNull();
  release();
  await settled();
  expect(screen.getByText("$328,400")).toBeDefined();
});

it("drops the results when the window just closes", async () => {
  const { api, reads, hold } = recorded();
  hold();
  await openWindow(api, /^Weekly sales/);
  await settled();
  fireEvent.click(screen.getByRole("button", { name: "Close window" }));
  expect(reads.length).toBeGreaterThan(0);
  await waitFor(() => {
    expect(reads.every(([, , , options]) => options?.signal?.aborted === true)).toBe(true);
  });
});
