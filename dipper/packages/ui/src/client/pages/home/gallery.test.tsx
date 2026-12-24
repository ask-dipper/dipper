import { canBeOnHome, type HomeWidget } from "@dipper/core/browser";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { expect, it } from "bun:test";
import { DESK_CHAT, DESK_NOW, desktopApi } from "../../../../stories/sample-desktop.ts";
import { ApiError, type Api } from "../../api.ts";
import { PageChatProvider } from "../../page-chat.ts";
import { HomePage } from "./home.tsx";

async function openAdd(api: Api) {
  render(
    <PageChatProvider value={DESK_CHAT}>
      <HomePage api={api} now={DESK_NOW} name="Maya" />
    </PageChatProvider>,
  );
  fireEvent.click(await screen.findByRole("button", { name: "Add" }));
  const panel = within(await screen.findByRole("dialog", { name: "Add to Home" }));
  const search = panel.getByRole("combobox");
  return {
    panel,
    search,
    type: (value: string) => {
      fireEvent.change(search, { target: { value } });
    },
  };
}
const stored = async (api: Api) => (await api.getHomeLayout()).layout.items;
const headings = () =>
  [...document.querySelectorAll("[cmdk-group-heading]")].map((each) => each.textContent);

it("lists every kind of addition in one place, without conversations", async () => {
  const { panel, search } = await openAdd(desktopApi());
  expect(document.activeElement).toBe(search);
  await panel.findByRole("option", { name: /Net revenue over time/ });
  await waitFor(() => {
    expect(headings()).toEqual(["Widgets", "Apps", "Metrics", "Charts", "Skills"]);
  });
  expect(panel.queryByRole("option", { name: /Conversation|Why did returns/ })).toBeNull();
  fireEvent.click(panel.getByRole("option", { name: /more widgets/ }));
  expect(panel.queryByRole("option", { name: /Conversation/ })).toBeNull();
  expect(panel.getByRole("option", { name: /Folder/ })).toBeDefined();
  fireEvent.click(panel.getByRole("option", { name: "Show fewer widgets" }));
  expect(panel.queryByRole("option", { name: /Folder/ })).toBeNull();
});

it("searches all kinds at once and adds the best match with Enter", async () => {
  const api = desktopApi();
  const { panel, search, type } = await openAdd(api);
  await panel.findByRole("option", { name: /Net revenue over time/ });
  type("weekly");
  await waitFor(() => {
    expect(headings()).toEqual(["Apps", "Skills", "Charts"]);
  });
  fireEvent.keyDown(search, { key: "Enter" });
  await waitFor(async () => {
    const copies = (await stored(api)).filter(
      (item) => item.kind === "app" && item.target === "weekly-sales",
    );
    expect(copies).toHaveLength(2);
  });
  expect(screen.queryByRole("dialog", { name: "Add to Home" })).toBeNull();
});

it("leaves out scattered letters and says when nothing matches", async () => {
  const { panel, type } = await openAdd(desktopApi());
  await panel.findByRole("option", { name: /Net revenue over time/ });
  type("note");
  await waitFor(() => {
    expect(panel.getAllByRole("option")).toHaveLength(1);
  });
  expect(panel.getByRole("option", { name: /Note/ })).toBeDefined();
  type("zzzz");
  expect(await panel.findByText("Nothing matches “zzzz”.")).toBeDefined();
});

it("adds a link as a widget, from its form or an address in the search box", async () => {
  const api = desktopApi();
  const { panel } = await openAdd(api);
  fireEvent.click(panel.getByRole("option", { name: /Link/ }));
  fireEvent.change(panel.getByLabelText("Link address"), { target: { value: "http://a.com" } });
  fireEvent.click(panel.getByRole("button", { name: "Add link" }));
  expect(panel.getByRole("alert").textContent).toContain("HTTPS");
  fireEvent.click(panel.getByRole("button", { name: "Back to all" }));
  fireEvent.change(panel.getByRole("combobox"), { target: { value: "https://acme.com/plan" } });
  fireEvent.click(await panel.findByRole("option", { name: /Link to acme.com/ }));
  await waitFor(async () => {
    expect((await stored(api)).find((item) => item.kind === "link")).toMatchObject({
      target: "https://acme.com/plan",
    });
  });
});

it("keeps the other sections when one can’t load, and tries it again", async () => {
  let reads = 0;
  const base = desktopApi();
  const api = desktopApi(
    {},
    {
      listHomeWidgets: async (): Promise<HomeWidget[]> => {
        reads += 1;
        if (reads === 1) {
          throw new ApiError("Couldn’t read the charts.");
        }
        return base.listHomeWidgets();
      },
    },
  );
  const { panel } = await openAdd(api);
  const failed = await panel.findByRole("option", { name: /Couldn’t read the charts/ });
  expect(panel.getByRole("option", { name: /Weekly sales App/ })).toBeDefined();
  fireEvent.click(failed);
  expect(await panel.findByRole("option", { name: /Net revenue over time/ })).toBeDefined();
});

it("leaves out what needs the chat without it", async () => {
  const api = desktopApi();
  render(<HomePage api={api} now={DESK_NOW} name="Maya" />);
  fireEvent.click(await screen.findByRole("button", { name: "Add" }));
  await screen.findByRole("option", { name: /Net revenue over time/ });
  expect(headings()).toEqual(["Widgets", "Apps", "Metrics", "Charts"]);
  expect(screen.queryByRole("option", { name: /Ask Dipper/ })).toBeNull();
});

it("lists live numbers before shortcuts to the same metrics", async () => {
  const api = desktopApi();
  const { metrics } = await api.listMetrics();
  expect(metrics.some(canBeOnHome)).toBe(true);
  const { panel } = await openAdd(api);
  fireEvent.click(await panel.findByRole("option", { name: /more metrics/ }));
  const kinds = panel
    .getAllByRole("option", { name: /Live number|Metric shortcut/ })
    .map((row) => row.textContent.includes("Live number"));
  expect(kinds).toEqual(kinds.toSorted((a, b) => Number(b) - Number(a)));
});
