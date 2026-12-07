// @vitest-environment happy-dom
import type { StackInfo } from "@dipper/core/browser";
import { render, screen, within } from "@testing-library/react";
import { expect, test } from "vitest";
import { MAYA, sampleSession } from "../../../../stories/sample.ts";
import { fakeApi } from "../../../../test/client/fake-api.ts";
import { SettingsPage } from "./settings.tsx";

function show(stack: StackInfo, session = MAYA) {
  const api = fakeApi({ getStack: async () => Promise.resolve(stack) });
  return render(<SettingsPage section="stack" session={session} api={api} />);
}

test("shows Dipper and Pipelines versions with breaking update status and newest-first release notes", async () => {
  show({
    dipper: "0.0.7",
    pipelines: {
      pinned: "2.1.1",
      latest: "2.10.0",
      newer: [
        {
          version: "2.2.0",
          breaking: false,
          notes: "- Returns load four days per run. Upgrade step: none.",
        },
        {
          version: "2.10.0",
          breaking: true,
          notes:
            "- Breaking: `orders_load` is now `shop_orders_load`. Upgrade step: rename it in saved runs.",
        },
      ],
    },
  });
  expect(await screen.findByRole("heading", { level: 2, name: "Stack" })).toBeDefined();
  const versions = await screen.findByRole("region", { name: "Versions" });
  expect(within(versions).getByText("0.0.7")).toBeDefined();
  expect(within(versions).getByText("2.1.1")).toBeDefined();
  expect(within(versions).getByText("2.10.0 available · Breaking")).toBeDefined();

  const releases = screen.getByRole("region", { name: "Newer Pipelines releases" });
  expect(within(releases).getByText("2 releases behind")).toBeDefined();
  const [first, second] = [...releases.querySelectorAll("ol > li")];
  expect(first?.textContent).toContain("2.10.0");
  expect(first?.textContent).toContain("Breaking");
  expect(second?.textContent).toContain("2.2.0");
});

test("shows a non-breaking update chip and singular count for one newer release", async () => {
  show({
    dipper: "0.0.7",
    pipelines: {
      pinned: "2.1.1",
      latest: "2.2.0",
      newer: [
        {
          version: "2.2.0",
          breaking: false,
          notes: "- Returns load four days per run. Upgrade step: none.",
        },
      ],
    },
  });
  const versions = await screen.findByRole("region", { name: "Versions" });
  expect(within(versions).getByText("2.2.0 available")).toBeDefined();
  const releases = screen.getByRole("region", { name: "Newer Pipelines releases" });
  expect(within(releases).getByText("1 release behind")).toBeDefined();
});

test("shows No newer release in local notes when Pipelines matches the latest local release", async () => {
  show({
    dipper: "0.0.7",
    pipelines: {
      pinned: "2.10.0",
      latest: "2.10.0",
      newer: [],
    },
  });
  const versions = await screen.findByRole("region", { name: "Versions" });
  expect(within(versions).getByText("No newer release in local notes")).toBeDefined();
  expect(screen.queryByRole("region", { name: "Newer Pipelines releases" })).toBeNull();
});

test("shows nightly status and unreleased Pipelines changes", async () => {
  show({
    dipper: "0.0.7",
    pipelines: {
      pinned: "nightly",
      latest: "2.10.0",
      newer: [],
      unreleased: "- Adds incremental backoff for Shopify rate limits. Upgrade step: none.",
    },
  });
  const versions = await screen.findByRole("region", { name: "Versions" });
  expect(within(versions).getByText("nightly")).toBeDefined();
  expect(within(versions).getByText("Unreleased beyond 2.10.0")).toBeDefined();
  const unreleased = screen.getByRole("region", { name: "Unreleased Pipelines changes" });
  expect(within(unreleased).getByText("Beyond 2.10.0")).toBeDefined();
  expect(unreleased.textContent).toContain("Adds incremental backoff");
});

test("omits the Pipelines row completely when the workspace does not use Pipelines", async () => {
  show(
    { dipper: "0.0.7" },
    sampleSession({ current: "dev@acme.com", role: "developer", admin: false }),
  );
  const versions = await screen.findByRole("region", { name: "Versions" });
  expect(within(versions).getByText("0.0.7")).toBeDefined();
  expect(within(versions).queryByText("Pinned Pipelines version")).toBeNull();
  expect(screen.queryByRole("region", { name: "Newer Pipelines releases" })).toBeNull();
  expect(screen.getByText("The Dipper version running this workspace.")).toBeDefined();
});
