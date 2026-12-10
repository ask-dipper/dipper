// @vitest-environment happy-dom
import type { App, Component } from "@dipper/core/browser";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { PageChatProvider, type PageChat } from "../page-chat.ts";
import { useGaps } from "../data/use-gaps.ts";
import { ReadyProvider } from "../data/ready.tsx";
import { PageProvider } from "../page.ts";
import { ComponentView } from "./kinds/component.tsx";
import { shapeOf } from "./kinds/placeholder-shapes.tsx";
import { pageOf, renderComponent } from "../../../test/client/components/page.tsx";

const at = { x: 0, y: 0, w: 6, h: 18 };

const placeholder = {
  wants: ["sales.net_revenue", "orders.sales_channel"],
  categories: ["Online store", "Amazon", "Wholesale"],
};
const title = "Net revenue by channel";

const bar: Component = { id: "idea", type: "bar", at, title, placeholder };
const kpi: Component = { id: "idea", type: "kpi", at, title, placeholder };
const table: Component = { id: "idea", type: "table", at, title, placeholder };

const sketch = (component: Component): App => ({
  id: "weekly-sales",
  title: "Weekly sales",
  sketch: true,
  layout: [component],
});

const draw = (component: Component) => renderComponent(sketch(component), component, {});

/** Every digit the component writes: a placeholder writes none. */
const digits = (element: HTMLElement): string => element.textContent.replaceAll(/\D/g, "");

describe("a sketch's placeholder", () => {
  it("draws its title and the labels it lists, with no number, and reports it has drawn", async () => {
    const report = vi.fn();
    const { container } = render(
      <PageProvider value={pageOf(sketch(bar))}>
        <ReadyProvider value={report}>
          <ComponentView component={bar} />
        </ReadyProvider>
      </PageProvider>,
    );
    expect(screen.getByRole("heading", { name: "Net revenue by channel" })).toBeTruthy();
    for (const name of ["Online store", "Amazon", "Wholesale"]) {
      expect(screen.getByText(name)).toBeTruthy();
    }
    expect(container.querySelectorAll(".sketch-hatch")).toHaveLength(3);
    expect(digits(container)).toBe("");
    await waitFor(() => {
      expect(report).toHaveBeenCalledWith("idea", true);
    });
  });

  it("draws a KPI as hatched bars where its number and change would be", () => {
    const { container } = draw(kpi);
    expect(container.querySelectorAll(".sketch-hatch")).toHaveLength(2);
    expect(digits(container)).toBe("");
  });

  it("heads a table's columns with the members it wants, and lists its categories as rows", () => {
    draw(table);
    expect(screen.getAllByRole("columnheader").map((th) => th.textContent)).toEqual([
      "Net revenue",
      "Sales channel",
    ]);
    expect(screen.getAllByRole("row")).toHaveLength(4);
  });

  it("is the same shape each time the page opens, and another for another id", () => {
    expect(shapeOf("idea", 6)).toEqual(shapeOf("idea", 6));
    expect(shapeOf("idea", 6)).not.toEqual(shapeOf("other", 6));
    expect(Math.min(...shapeOf("idea", 50))).toBeGreaterThanOrEqual(0.25);
    expect(Math.max(...shapeOf("idea", 50))).toBeLessThanOrEqual(1);
  });

  /** The placeholder on a page whose gaps have loaded, with these callouts. */
  function onPage(gaps: Record<string, string[]>, callouts: App["callouts"] = []) {
    const app = { ...sketch(kpi), callouts };
    return render(
      <PageProvider value={{ ...pageOf(app), gaps }}>
        <ComponentView component={kpi} />
      </PageProvider>,
    );
  }

  /** The placeholder for someone with the chat, who can edit the app or not. */
  function withChat(gaps: Record<string, string[]>, canEdit: boolean) {
    const chat: PageChat = { conversations: [], ask: vi.fn(), open: vi.fn() };
    render(
      <PageChatProvider value={chat}>
        <PageProvider value={{ ...pageOf(sketch(kpi)), gaps, canEdit }}>
          <ComponentView component={kpi} />
        </PageProvider>
      </PageChatProvider>,
    );
    return chat.ask;
  }

  it("keeps the sketch open without Ready or Promote when the gap check fails", async () => {
    const app = sketch(kpi);
    const check = Promise.withResolvers<Record<string, string[]>>();
    const api = { ...pageOf(app).api, listGaps: vi.fn(async () => check.promise) };
    const chat: PageChat = { conversations: [], ask: vi.fn(), open: vi.fn() };
    function CheckedSketch() {
      const gaps = useGaps(app, api);
      return (
        <PageChatProvider value={chat}>
          <PageProvider value={{ ...pageOf(app), gaps, canEdit: true }}>
            <ComponentView component={kpi} />
          </PageProvider>
        </PageChatProvider>
      );
    }
    render(<CheckedSketch />);
    expect(api.listGaps).toHaveBeenCalledOnce();
    await act(async () => {
      check.reject(new Error("Cube is down"));
      await check.promise.catch(() => undefined);
    });
    expect(screen.getByRole("heading", { name: title })).toBeTruthy();
    expect(screen.queryByText("Ready")).toBeNull();
    expect(screen.queryByRole("button", { name: "Promote" })).toBeNull();
  });

  it("asks Dipper to promote a ready placeholder, for an editor", () => {
    const ask = withChat({}, true);
    fireEvent.click(screen.getByRole("button", { name: "Promote" }));
    expect(ask).toHaveBeenCalledWith({
      text: "Promote Net revenue by channel on the Weekly sales sketch.",
    });
  });

  it("asks Dipper to draft the metric a gap needs, for an editor", () => {
    const ask = withChat({ idea: ["orders.sales_channel"] }, true);
    fireEvent.click(screen.getByRole("button", { name: "Needs a metric" }));
    expect(ask).toHaveBeenCalledWith({
      text: "Draft the metric Net revenue by channel on the Weekly sales sketch needs: orders.sales_channel.",
    });
  });

  it("offers a viewer nothing to ask", () => {
    withChat({}, false);
    expect(screen.queryByRole("button", { name: "Promote" })).toBeNull();
    expect(screen.getByText("Ready")).toBeTruthy();
  });

  it("says it is ready once nothing it wants is missing", () => {
    const { container } = onPage({});
    expect(screen.getByText("Ready")).toBeTruthy();
    expect(container.querySelector("[data-gap]")).toBeNull();
  });

  it("is a gap, with a dashed border, when the model lacks a member it wants", () => {
    const { container } = onPage({ idea: ["orders.sales_channel"] });
    expect(screen.getByText("Needs a metric").getAttribute("title")).toBe(
      "Needs orders.sales_channel",
    );
    expect(container.querySelector("[data-gap]")).toBeTruthy();
    expect(screen.queryByText("Ready")).toBeNull();
  });

  it("says neither while its gaps load", () => {
    render(<ComponentView component={kpi} />, {
      wrapper: ({ children }) => (
        <PageProvider value={pageOf(sketch(kpi))}>{children}</PageProvider>
      ),
    });
    expect(screen.queryByText("Ready")).toBeNull();
    expect(screen.queryByText("Needs a metric")).toBeNull();
  });

  it("shows the callouts pinned to it, each with who wrote it, and none pinned elsewhere", () => {
    onPage({}, [
      { id: "mine", on: "idea", text: "Compare to last year.", by: "Dipper" },
      { id: "page", text: "For Monday." },
    ]);
    const notes = screen.getByRole("list", { name: "Callouts" });
    expect(notes.textContent).toBe("Compare to last year.Dipper");
  });

  it("draws its callouts on top of its card, not inside it, where the card would cut them off", () => {
    onPage({}, [{ id: "mine", on: "idea", text: "Compare to last year.", by: "Dipper" }]);
    const notes = screen.getByRole("list", { name: "Callouts" });
    expect(notes.closest("[data-component]")).toBeNull();
  });
});
