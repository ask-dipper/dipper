import type { CustomSavedChecks } from "@dipper/core/browser";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "bun:test";
import {
  CRM_APP,
  CRM_BUNDLE,
  CRM_DRAFT,
  CRM_PACKAGE,
  CRM_REVIEW,
  SETTING,
} from "../../../stories/sample-custom-app.ts";
import { draftView, fakeApi, liveApp } from "../../../test/client/fake-api.ts";
import { PageChatProvider, type PageChat } from "../page-chat.ts";
import { OpenedApp, type PageApi } from "../pages/app/opened-app.tsx";
import type { Api } from "../api.ts";
import { SandboxFrame } from "./sandbox-frame.tsx";

function pageApi(overrides: Partial<Api> = {}): PageApi {
  return fakeApi({
    listPins: async () => Promise.resolve([]),
    getCustomApp: async () => Promise.resolve(CRM_PACKAGE),
    bundleCustomApp: async () => Promise.resolve(CRM_BUNDLE),
    ...overrides,
  });
}

describe("CustomAppPage", () => {
  it("sends the app its theme on load without waiting for a hello", async () => {
    render(
      <SandboxFrame appId={CRM_APP.id} title={CRM_APP.title} isDraft={false} api={pageApi()} />,
    );
    const frame = await screen.findByTitle(CRM_APP.title);
    const postMessage = vi.fn();
    Object.defineProperty(frame, "contentWindow", { value: { postMessage } });
    fireEvent.load(frame);
    expect(postMessage.mock.calls).toEqual([
      [{ type: "dipper:theme", dark: false, accent: null }, "*"],
    ]);
  });

  it("renders the custom app shell, Data & safety dialog, and immersive full screen", async () => {
    const chat: PageChat = { conversations: [], ask: vi.fn(), open: vi.fn() };
    render(
      <PageChatProvider value={chat}>
        <OpenedApp
          id="retention-crm"
          opened={{ app: liveApp(CRM_APP, { edit: true }), draft: undefined }}
          api={pageApi()}
          reopen={vi.fn()}
          setting={SETTING}
        />
      </PageChatProvider>,
    );

    const frame = await screen.findByTitle("Retention CRM");
    expect(frame.tagName).toBe("IFRAME");
    expect(frame.getAttribute("sandbox")).toBe("allow-scripts");
    expect(frame.getAttribute("srcdoc")).toContain("Retention CRM Sandbox");
    expect(screen.getByText("Custom app")).toBeDefined();
    // The top bar's Ask is the one way into the chat: the app's header adds no second button.
    expect(screen.queryByRole("button", { name: /Ask Dipper/ })).toBeNull();

    // Open Data & safety dialog and verify capabilities and tables show up.
    fireEvent.click(screen.getByRole("button", { name: /Data & safety/ }));
    expect(await screen.findByText(/Data & safety · Retention CRM/)).toBeDefined();
    expect(screen.getByText("churn_score")).toBeDefined();
    expect(await screen.findByText("notes")).toBeDefined();
    fireEvent.keyDown(document, { key: "Escape" });

    // Enter full screen and exit via Escape.
    fireEvent.click(screen.getByRole("button", { name: /Full screen/ }));
    expect(screen.getByRole("region", { name: "Retention CRM full screen" })).toBeDefined();
    expect(screen.getByRole("button", { name: /Exit full screen/ })).toBeDefined();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("region", { name: "Retention CRM full screen" })).toBeNull();
  });

  it("shows capability diff, automated checks, and migrations in Review for a custom app draft", async () => {
    const publishDraft = vi.fn(async () =>
      Promise.resolve({
        app: {
          id: "retention-crm",
          title: "Retention CRM",
          visibility: "workspace" as const,
          groups: [],
          locked: false,
          components: [],
          createdAt: "2026-11-01T00:00:00.000Z",
          updatedAt: "2026-11-18T14:00:00.000Z",
          can: {
            edit: true,
            setVisibility: true,
            setOwner: false,
            lock: true,
            archive: true,
            restore: false,
          },
        },
        message: "Retention CRM: Add wholesale kanban board",
      }),
    );

    render(
      <OpenedApp
        id="retention-crm"
        opened={{ app: liveApp(CRM_APP, { edit: true }), draft: CRM_DRAFT }}
        api={pageApi({ publishDraft })}
        reopen={vi.fn()}
        setting={SETTING}
      />,
    );

    expect(await screen.findByTitle("Retention CRM")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Review" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Dipper’s checks")).toBeDefined();
    expect(within(dialog).getByText("It asks for new access")).toBeDefined();
    expect(within(dialog).getByText("+ wholesale")).toBeDefined();
    expect(within(dialog).getByText("Changes to what it saves")).toBeDefined();
    expect(within(dialog).getByText("tables/wholesale.yaml")).toBeDefined();
  });

  it("sends Publish to Review until the person accepts a check that failed on live data", async () => {
    const path = "tests/period.interaction.json";
    const failed = { path, status: "failed" as const, live: true, problems: ["No rows."] };
    const draft = (saved: CustomSavedChecks, problems: string[] = []) =>
      draftView(CRM_APP, { version: 2, problems, customReview: { ...CRM_REVIEW, saved } });
    const publishDraft = vi.fn(async () => Promise.reject(new Error("Stop here.")));
    const testDraft = vi.fn(async () =>
      Promise.resolve(
        draft({ ranAt: "2026-11-18T14:00:00.000Z", by: "li@acme.com", checks: [failed] }),
      ),
    );
    render(
      <OpenedApp
        id="retention-crm"
        opened={{
          app: liveApp(CRM_APP, { edit: true }),
          draft: draft({ checks: [{ ...failed, status: "not_run", live: false, problems: [] }] }, [
            "The saved checks haven't run on this version.",
          ]),
        }}
        api={pageApi({ publishDraft, testDraft })}
        reopen={vi.fn()}
        setting={SETTING}
      />,
    );
    await screen.findByTitle("Retention CRM");
    fireEvent.click(screen.getByRole("button", { name: "Review" }));
    fireEvent.click(await screen.findByRole("button", { name: "Run checks" }));
    const box = await screen.findByRole("checkbox", { name: /Publish even though/ });
    expect(testDraft).toHaveBeenCalledWith("retention-crm", 2);
    expect(screen.getByText("No rows.")).toBeDefined();
    fireEvent.keyDown(document, { key: "Escape" });

    // The header's Publish can't skip the question.
    fireEvent.click(screen.getByRole("button", { name: /^Publish/ }));
    const dialog = within(await screen.findByRole("dialog"));
    expect(publishDraft).not.toHaveBeenCalled();
    const publish = dialog.getByRole("button", { name: "Publish" });
    expect(publish.hasAttribute("disabled")).toBe(true);
    expect(box.isConnected).toBe(false);
    fireEvent.click(dialog.getByRole("checkbox", { name: /Publish even though/ }));
    fireEvent.click(publish);
    expect(publishDraft).toHaveBeenCalledWith("retention-crm", 2, [path], undefined);
    // The refused publish leaves Review open to try again.
    expect(await dialog.findByRole("button", { name: "Publish" })).toBeDefined();
  });

  it("asks in Review whether a first publish copies the draft's records, with yes as the default", async () => {
    const records = {
      firstPublish: true,
      tables: [{ table: "notes", count: 16 }],
      says: "This draft has 16 records in notes.",
    };
    const publishDraft = vi.fn(async () => Promise.reject(new Error("Stop here.")));
    const draft = draftView(CRM_APP, {
      version: 2,
      published: false,
      customReview: { ...CRM_REVIEW, records },
    });
    render(
      <OpenedApp
        id="retention-crm"
        opened={{ app: liveApp(CRM_APP, { edit: true }), draft }}
        api={pageApi({ publishDraft })}
        reopen={vi.fn()}
        setting={SETTING}
      />,
    );
    await screen.findByTitle("Retention CRM");
    expect(screen.getByRole("note").textContent).toContain("Draft data.");
    fireEvent.click(screen.getByRole("button", { name: /^Publish/ }));
    const dialog = within(await screen.findByRole("dialog"));
    expect(publishDraft).not.toHaveBeenCalled();
    expect(dialog.getByText(records.says)).toBeDefined();
    fireEvent.click(dialog.getByRole("button", { name: "Publish" }));
    expect(publishDraft).toHaveBeenLastCalledWith("retention-crm", 2, [], "copy");
    await dialog.findByRole("button", { name: "Publish" });
    fireEvent.click(dialog.getByRole("checkbox", { name: /Copy these records/ }));
    fireEvent.click(dialog.getByRole("button", { name: "Publish" }));
    expect(publishDraft).toHaveBeenLastCalledWith("retention-crm", 2, [], "keep");
  });

  it("presses Dipper's shortcuts on the page when the app's frame holds the keyboard", async () => {
    render(
      <OpenedApp
        id="retention-crm"
        opened={{ app: liveApp(CRM_APP, { edit: true }), draft: undefined }}
        api={pageApi()}
        reopen={vi.fn()}
        setting={SETTING}
      />,
    );
    const frame = await screen.findByTitle("Retention CRM");
    if (!(frame instanceof HTMLIFrameElement)) {
      throw new Error("Expected the app's frame.");
    }
    const pressed: string[] = [];
    const onKey = (event: KeyboardEvent): void => {
      pressed.push(`${event.metaKey ? "meta+" : ""}${event.shiftKey ? "shift+" : ""}${event.key}`);
    };
    window.addEventListener("keydown", onKey);
    const say = (data: unknown): void => {
      act(() => {
        window.dispatchEvent(
          new MessageEvent("message", { data, origin: "null", source: frame.contentWindow }),
        );
      });
    };
    const key = { type: "dipper:key", metaKey: true, ctrlKey: false, shiftKey: false };
    say({ ...key, key: "j" });
    say({ ...key, key: "k" });
    say({ ...key, key: "j", shiftKey: true });
    // Only Dipper's own shortcuts cross: an app can't press any other key on the page.
    say({ ...key, key: "z" });
    window.removeEventListener("keydown", onKey);
    expect(pressed).toEqual(["meta+j", "meta+k", "meta+shift+j"]);
  });
});
