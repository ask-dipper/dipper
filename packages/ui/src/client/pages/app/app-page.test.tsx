// @vitest-environment happy-dom
import type { ThemeResult } from "@dipper/core/browser";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PageChatProvider, type PageChat } from "../../page-chat.ts";
import { fakeApi } from "../../../../test/client/fake-api.ts";
import { showHostMode } from "../../theme/mode.ts";
import { AppView } from "../../app-view/app-view.tsx";

afterEach(() => {
  showHostMode("light");
});

const theme: ThemeResult = {
  chart: { light: { "--chart-1": "navy" }, dark: { "--chart-1": "skyblue" } },
  colors: {},
};

describe("an app's series colors", () => {
  it("are the theme's for the mode on screen", () => {
    const { container } = render(
      <AppView
        app={{ id: "empty", title: "Empty", layout: [] }}
        theme={theme}
        weekStart="monday"
        timezone="America/New_York"
        api={fakeApi({})}
      />,
    );
    const root = container.querySelector("[data-app]");
    expect(root?.getAttribute("style")).toContain("--chart-1: navy");
    act(() => {
      showHostMode("dark");
    });
    expect(root?.getAttribute("style")).toContain("--chart-1: skyblue");
    act(() => {
      showHostMode("light");
    });
    expect(root?.getAttribute("style")).toContain("--chart-1: navy");
  });
});

describe("an app with no components", () => {
  const empty = (canEdit: boolean) => (
    <AppView
      app={{ id: "empty", title: "Empty", layout: [] }}
      theme={theme}
      weekStart="monday"
      timezone="America/New_York"
      api={fakeApi({})}
      canEdit={canEdit}
    />
  );
  const chat = (): PageChat => ({ conversations: [], ask: vi.fn(), open: vi.fn() });

  it("asks an editor to have Dipper add a chart, with a button that opens the chat", () => {
    const page = chat();
    const { container } = render(<PageChatProvider value={page}>{empty(true)}</PageChatProvider>);
    expect(screen.getByRole("heading", { name: "Ask Dipper to add a chart" })).toBeDefined();
    // The bird sits at the edge of its pond.
    expect(container.querySelector("[data-empty-app] [data-pond] [data-bird-eye]")).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Ask Dipper" }));
    // No words: the panel only opens.
    expect(page.ask).toHaveBeenCalledWith({ text: "" });
  });

  it("only says the app is empty to someone who can't edit it", () => {
    render(<PageChatProvider value={chat()}>{empty(false)}</PageChatProvider>);
    expect(screen.getByRole("heading", { name: "Nothing here yet" })).toBeDefined();
    expect(screen.queryByRole("button", { name: "Ask Dipper" })).toBeNull();
  });

  it("only says the app is empty where there is no chat", () => {
    render(empty(true));
    expect(screen.getByRole("heading", { name: "Nothing here yet" })).toBeDefined();
    expect(screen.queryByRole("button", { name: "Ask Dipper" })).toBeNull();
  });
});
