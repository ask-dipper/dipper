import { render, screen, within } from "@testing-library/react";
import { expect, it } from "bun:test";
import { appSummary, fakeApi, hubSummary } from "../../../test/client/fake-api.ts";
import { sampleSession } from "../../../stories/sample.ts";
import { AppsPage } from "../pages/apps/apps.tsx";
import { SettingsPage } from "../pages/settings/settings.tsx";

/** The rail's headings and links, such as "Hubs" and "/apps?hub=sales Sales 2", the open one starred. */
const railOf = (name: string): string[] =>
  [...screen.getByRole("navigation", { name }).querySelectorAll("p, a")].map((item) =>
    item instanceof HTMLAnchorElement
      ? [
          item.getAttribute("aria-current") === "page" ? "*" : "",
          item.getAttribute("href") ?? "",
          " ",
          [...item.childNodes]
            .map((node) => node.textContent)
            .join(" ")
            .trim(),
        ].join("")
      : item.textContent,
  );

it("lists the settings under their halves, with the open one marked", () => {
  render(
    <SettingsPage
      section="appearance"
      session={sampleSession({ admin: true })}
      api={fakeApi({})}
    />,
  );
  expect(railOf("Settings")).toEqual([
    "Your account",
    "/settings/profile Profile",
    "*/settings/appearance Appearance",
    "/settings/tokens Tokens",
    "/settings/devices Apps and devices",
    "/settings/mcp MCP sign-ins",
    "Workspace",
    "/settings/people People",
    "/settings/groups Groups and scopes",
    "/settings/api AI and API keys",
    "/settings/all-tokens All tokens",
    "/settings/all-devices All apps and devices",
    "/settings/all-routines All routines",
    "/settings/mcp-servers MCP servers",
    "/settings/usage Usage",
    "/settings/stack Stack",
  ]);
});

it("lists all apps, the hubs, and an editor's archive, each with its count", async () => {
  const api = fakeApi({
    listApps: async () => Promise.resolve([appSummary("a", "A"), appSummary("b", "B")]),
    listHubs: async () =>
      Promise.resolve([hubSummary("sales", "Sales", { apps: ["a"] }), hubSummary("ads", "Ads")]),
    listArchivedApps: async () => Promise.resolve([appSummary("old", "Old")]),
    listPins: async () => Promise.resolve([]),
    recentApps: async () => Promise.resolve([]),
    calendar: async () => Promise.resolve({ weekStart: "monday", timezone: "America/New_York" }),
  });
  const { unmount } = render(
    <AppsPage api={api} person={{ email: "maya@acme.com", editor: true }} />,
  );
  await within(await screen.findByRole("navigation", { name: "App lists" })).findByText("1");
  const hubs = ["*/apps All apps 4", "Hubs", "/apps?hub=ads Ads 0", "/apps?hub=sales Sales 1"];
  expect(railOf("App lists")).toEqual([...hubs, "/apps?show=archived Archived 1"]);
  unmount();
  render(<AppsPage api={api} person={{ email: "sam@acme.com", editor: false }} />);
  await screen.findByRole("navigation", { name: "App lists" });
  expect(railOf("App lists")).toEqual(hubs);
});
