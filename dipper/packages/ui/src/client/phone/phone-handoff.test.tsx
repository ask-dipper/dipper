import type { AppSummary, HubSummary } from "@dipper/core/browser";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "bun:test";
import type { Session } from "../api.ts";
import { PhoneHandoff } from "./phone-handoff.tsx";

afterEach(cleanup);

const VIEWER: Session = {
  signedIn: true,
  current: "sam@acme.com",
  name: "Sam Rivera",
  role: "viewer",
  fluency: "plain",
  admin: false,
  picked: false,
  groups: [],
  admins: ["maya@acme.com"],
  methods: ["google"],
  people: [],
};

const NON_WAREHOUSE_ADMIN: Session = {
  ...VIEWER,
  current: "maya@acme.com",
  name: "Maya Chen",
  admin: true,
};

const VISIBLE_APPS: readonly AppSummary[] = [
  {
    id: "weekly-sales",
    title: "Weekly sales",
    visibility: "workspace",
    owner: "maya@acme.com",
    groups: [],
    locked: false,
    components: [],
    createdAt: "2026-12-01T00:00:00Z",
    updatedAt: "2026-12-28T06:00:00Z",
    updatedBy: "maya@acme.com",
    can: {
      edit: false,
      setVisibility: false,
      setOwner: false,
      lock: false,
      archive: false,
      restore: false,
    },
  },
];

const VISIBLE_HUBS: readonly HubSummary[] = [
  {
    id: "finance-hub",
    title: "Finance",
    apps: ["weekly-sales"],
    filters: [],
    createdAt: "2026-12-01T00:00:00Z",
    updatedAt: "2026-12-28T06:00:00Z",
    updatedBy: "maya@acme.com",
    can: { edit: false },
  },
];

describe("PhoneHandoff", () => {
  it("names a visible app and offers Ask Dipper and Open Pulse", async () => {
    const asked: string[] = [];
    let openedPulse = false;
    const view = render(
      <PhoneHandoff
        pathname="/apps/weekly%2Dsales"
        session={VIEWER}
        api={{ listApps: async () => Promise.resolve([...VISIBLE_APPS]) }}
        chatAvailable
        onAskChat={(prompt) => {
          asked.push(prompt);
        }}
        onOpenPulse={() => {
          openedPulse = true;
        }}
      />,
    );

    await waitFor(() => {
      expect(view.getByText("Weekly sales is built for bigger screens")).toBeTruthy();
    });

    fireEvent.click(view.getByRole("button", { name: "Ask Dipper about Weekly sales" }));
    expect(asked).toEqual(["Give me the highlights from [Weekly sales](app:weekly-sales)."]);

    fireEvent.click(view.getByRole("button", { name: "Open Pulse" }));
    expect(openedPulse).toBe(true);
  });

  it("names a visible hub and never reveals restricted or missing apps", async () => {
    const hubView = render(
      <PhoneHandoff
        pathname="/hubs/finance-hub"
        session={VIEWER}
        api={{ listHubs: async () => Promise.resolve([...VISIBLE_HUBS]) }}
        chatAvailable
        onAskChat={() => undefined}
        onOpenPulse={() => undefined}
      />,
    );
    await waitFor(() => {
      expect(hubView.getByText("Finance is built for bigger screens")).toBeTruthy();
    });
    hubView.unmount();

    const secretView = render(
      <PhoneHandoff
        pathname="/apps/secret-board"
        session={VIEWER}
        api={{ listApps: async () => Promise.resolve([...VISIBLE_APPS]) }}
        chatAvailable
        onAskChat={() => undefined}
        onOpenPulse={() => undefined}
      />,
    );

    await waitFor(() => {
      expect(secretView.getByText("Dipper works on bigger screens!")).toBeTruthy();
    });
    expect(secretView.queryByRole("button", { name: /Ask Dipper about/u })).toBeNull();
    expect(secretView.getByRole("button", { name: "Open Pulse" })).toBeTruthy();
  });

  it.each([
    ["/hubs/finance-hub", "[Finance](hub:finance-hub)"],
    ["/hubs/finance-hub/weekly-sales", "[Weekly sales](app:weekly-sales)"],
    ["/data-health", "[Data health](page:data-health)"],
  ])("asks about exactly what %s names", async (pathname, tag) => {
    const asked: string[] = [];
    const view = render(
      <PhoneHandoff
        pathname={pathname}
        session={VIEWER}
        api={{
          listApps: async () => Promise.resolve([...VISIBLE_APPS]),
          listHubs: async () => Promise.resolve([...VISIBLE_HUBS]),
        }}
        chatAvailable
        onAskChat={(prompt) => {
          asked.push(prompt);
        }}
        onOpenPulse={() => undefined}
      />,
    );
    fireEvent.click(await view.findByRole("button", { name: /^Ask Dipper about/u }));
    expect(asked).toEqual([`Give me the highlights from ${tag}.`]);
  });

  it("names the keys in Settings for a developer, and not for a viewer", () => {
    for (const [session, title] of [
      [{ ...VIEWER, role: "developer" }, "Settings is built for bigger screens"],
      [VIEWER, "Dipper works on bigger screens!"],
    ] as const) {
      const view = render(
        <PhoneHandoff
          pathname="/settings/api"
          session={session}
          api={{}}
          chatAvailable
          onAskChat={() => undefined}
          onOpenPulse={() => undefined}
        />,
      );
      expect(view.getByText(title)).toBeTruthy();
      view.unmount();
    }
  });

  it("gates warehouse-only data routes and admin-only settings routes", () => {
    const dataView = render(
      <PhoneHandoff
        pathname="/data/raw"
        session={NON_WAREHOUSE_ADMIN}
        api={{}}
        chatAvailable
        onAskChat={() => undefined}
        onOpenPulse={() => undefined}
      />,
    );
    expect(dataView.getByText("Dipper works on bigger screens!")).toBeTruthy();
    dataView.unmount();

    const settingsView = render(
      <PhoneHandoff
        pathname="/settings/people"
        session={VIEWER}
        api={{}}
        chatAvailable
        onAskChat={() => undefined}
        onOpenPulse={() => undefined}
      />,
    );
    expect(settingsView.getByText("Dipper works on bigger screens!")).toBeTruthy();
    settingsView.unmount();

    const allowedSettings = render(
      <PhoneHandoff
        pathname="/settings/profile"
        session={VIEWER}
        api={{}}
        chatAvailable={false}
        onAskChat={() => undefined}
        onOpenPulse={() => undefined}
      />,
    );
    expect(allowedSettings.getByText("Settings is built for bigger screens")).toBeTruthy();
    expect(allowedSettings.queryByRole("button", { name: /Ask Dipper about/u })).toBeNull();
  });
});
