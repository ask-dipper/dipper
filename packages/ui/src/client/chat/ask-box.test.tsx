// The ask box while typing: words that name one metric are tagged, a word that names several opens
// "Did you mean", and what is sent holds a tag for each.
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "bun:test";
import { ACME_METRICS } from "../../../stories/sample-metrics.ts";
import { AskBox } from "./ask-box.tsx";
import {
  copyPasteAll,
  pasteIn,
  typeAfter,
  typeIn,
} from "../../../test/client/chat/ask-box-fixtures.ts";
import { MentionablesProvider, type Mentionable } from "./mentions.ts";
import { APRIL_BAR, GROSS_SALES_NODE } from "../../../test/client/chat/panel-fixtures.tsx";
import type { About } from "./ask-box.tsx";
import { PersonBubble } from "./messages.tsx";
import { MetricsProvider, metricsByName } from "../components/metric-card.tsx";

/** Acme's metrics, with "revenue" as a word for gross revenue too, so it names two. */
const METRICS = metricsByName(
  ACME_METRICS.metrics.map((metric) =>
    metric.name === "sales.gross_revenue"
      ? { ...metric, aliases: [...metric.aliases, "revenue"] }
      : metric,
  ),
);

function show(said?: readonly string[]) {
  const onSend = vi.fn();
  const box = (saying?: readonly string[]) => (
    <MetricsProvider value={METRICS}>
      <AskBox placeholder="Ask a question…" onSend={onSend} said={saying} />
    </MetricsProvider>
  );
  const { rerender } = render(box(said));
  const field = screen.getByRole("textbox", { name: "Ask a question…" });
  const send = (): void => {
    fireEvent.keyDown(field, { key: "Enter" });
  };
  const say = (saying: readonly string[]): void => {
    rerender(box(saying));
  };
  return { box: field, onSend, send, say };
}

describe("the ask box", () => {
  it("disables Send while the first message is pending", () => {
    const onSend = vi.fn();
    render(<AskBox placeholder="Ask a question…" onSend={onSend} blocked />);
    const box = screen.getByRole("textbox", { name: "Ask a question…" });
    typeIn(box, "Follow up");
    expect(screen.getByRole("button", { name: "Send" })).toHaveProperty("disabled", true);
    fireEvent.keyDown(box, { key: "Enter" });
    expect(onSend).not.toHaveBeenCalled();
    expect(box.textContent).toBe("Follow up");
  });

  it("overrides ProseMirror wrapping so long pasted URLs stay inside the box", () => {
    const url =
      "https://docs.google.com/spreadsheets/d/1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms/edit?usp=sharing&gid=1234567890";
    const { box, onSend, send } = show();
    pasteIn(box, url);
    expect(box.textContent).toBe(url);
    expect(box.className).toContain("wrap-anywhere!");
    expect(box.className).toContain("overflow-x-hidden");
    send();
    expect(onSend).toHaveBeenCalledWith({ typed: url, text: url });
  });

  it("keeps the editor mounted and focused when the thinking picker appears", () => {
    const onSend = vi.fn();
    const { rerender } = render(<AskBox placeholder="Ask a question…" onSend={onSend} />);
    const box = screen.getByRole("textbox", { name: "Ask a question…" });
    box.focus();
    typeIn(box, "Drafting");
    expect(document.activeElement).toBe(box);
    rerender(
      <AskBox
        placeholder="Ask a question…"
        onSend={onSend}
        thinking={{
          level: "high",
          levels: ["off", "low", "medium", "high"],
          disabled: false,
          select: vi.fn(),
        }}
      />,
    );
    expect(screen.getByRole("textbox", { name: "Ask a question…" })).toBe(box);
    expect(document.activeElement).toBe(box);
    expect(box.textContent).toBe("Drafting");
  });

  it("tags a word that names one metric quietly, and sends it as a tag", () => {
    const { box, onSend, send } = show();
    const idle = screen.getByRole("button", { name: "Send" });
    expect(idle).toHaveProperty("disabled", true);
    // Quiet grey while there is nothing to send, not a faded coral that looks broken.
    expect(idle.className).toContain("disabled:bg-sunken");
    expect(idle.className).not.toContain("opacity");
    typeIn(box, "How many orders last week?");
    const tagged = box.querySelector('[data-metric="orders.count"]');
    expect(tagged?.textContent).toBe("orders");
    expect(tagged?.getAttribute("title")).toMatch(/^Orders: /);
    expect(screen.queryByRole("listbox")).toBeNull();
    send();
    expect(onSend).toHaveBeenCalledWith({
      text: "How many [orders](metric:orders.count) last week?",
      typed: "How many orders last week?",
    });
    expect(box.textContent).toBe("");
  });

  it("offers what a word that names several may mean, and makes the one picked a chip", async () => {
    const { box, onSend, send } = show();
    typeIn(box, "What was revenue");
    const menu = screen.getByRole("listbox", { name: "Did you mean, for revenue" });
    const options = within(menu).getAllByRole("option");
    expect(options.map((option) => option.textContent).toSorted()).toEqual<unknown>([
      expect.stringMatching(/^Gross revenue./),
      expect.stringMatching(/^Net revenue./),
    ]);
    fireEvent.click(within(menu).getByRole("option", { name: /^Gross revenue/ }));
    expect(screen.queryByRole("listbox")).toBeNull();
    const chip = box.querySelector('[data-type="mention"]');
    await waitFor(() => {
      expect(chip?.textContent).toBe("revenue");
    });
    expect(chip?.getAttribute("title")).toMatch(/^Gross revenue: /);
    send();
    expect(onSend).toHaveBeenCalledWith({
      typed: "What was",
      text: "What was [revenue](metric:sales.gross_revenue)",
    });
  });

  it("picks with the arrow keys and Enter, and holds the choice for the word typed again", () => {
    const { box, onSend, send } = show();
    typeIn(box, "revenue");
    fireEvent.keyDown(box, { key: "ArrowDown" });
    const [first] = screen.getAllByRole("option");
    expect(first?.getAttribute("aria-selected")).toBe("true");
    const member = (first?.textContent ?? "").includes("Gross")
      ? "sales.gross_revenue"
      : "sales.net_revenue";
    send();
    expect(onSend).not.toHaveBeenCalled();
    expect(box.querySelector('[data-type="mention"]')?.getAttribute("data-metric")).toBe(member);
    send();
    expect(onSend).toHaveBeenCalledWith({ text: `[revenue](metric:${member})` });
  });

  it("sends a word nobody chose as it was typed, since choosing is optional", () => {
    const { box, onSend, send } = show();
    typeIn(box, "revenue by week");
    typeIn(box, "revenue");
    fireEvent.keyDown(box, { key: "Escape" });
    expect(screen.queryByRole("listbox")).toBeNull();
    typeIn(box, "Revenues");
    expect(screen.getByRole("listbox")).toBeDefined();
    send();
    expect(onSend).toHaveBeenCalledWith({ typed: "Revenues", text: "Revenues" });
  });

  it("holds a choice an earlier question in the conversation made", () => {
    const { box, onSend, send } = show(["How was [revenue](metric:sales.net_revenue) last week?"]);
    typeIn(box, "And revenue this week?");
    expect(screen.queryByRole("listbox")).toBeNull();
    send();
    expect(onSend).toHaveBeenCalledWith({
      typed: "And revenue this week?",
      text: "And [revenue](metric:sales.net_revenue) this week?",
    });
  });

  it("leaves pasted text as it is, so pasted SQL reaches the agent unchanged", () => {
    const { box, onSend, send } = show();
    pasteIn(box, "select o.net_revenue_amount,\n  orders\nfrom x");
    expect(box.querySelector("[data-metric]")).toBeNull();
    expect(screen.queryByRole("listbox")).toBeNull();
    typeAfter(box, " How many orders?");
    send();
    expect(onSend).toHaveBeenCalledWith({
      typed: "select o.net_revenue_amount,\n  orders\nfrom x How many orders?",
      text: "select o.net_revenue_amount,\n  orders\nfrom x How many [orders](metric:orders.count)?",
    });
  });

  it("tags words typed after a chip, and counts a box holding only a chip as a question", () => {
    const { box, onSend, send } = show();
    typeIn(box, "revenue");
    fireEvent.click(screen.getByRole("option", { name: /^Gross revenue/ }));
    expect(screen.getByRole("button", { name: "Send" })).toHaveProperty("disabled", false);
    typeAfter(box, " and orders");
    send();
    expect(onSend).toHaveBeenCalledWith({
      typed: "and orders",
      text: "[revenue](metric:sales.gross_revenue) and [orders](metric:orders.count)",
    });
  });

  it("tags a waiting word once a later question in the conversation chooses it", () => {
    const { box, say } = show();
    typeIn(box, "What was revenue");
    expect(box.querySelector("[data-metric]")).toBeNull();
    say(["How was [revenue](metric:sales.net_revenue) last week?"]);
    expect(box.querySelector('[data-metric="sales.net_revenue"]')?.textContent).toBe("revenue");
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("sends lines of chips, tagged words, and pasted text as they were", () => {
    const { box, onSend, send } = show();
    typeIn(box, "revenue");
    fireEvent.click(screen.getByRole("option", { name: /^Net revenue/ }));
    typeAfter(box, " by orders");
    fireEvent.keyDown(box, { key: "Enter", shiftKey: true });
    pasteIn(box, "orders (raw)");
    typeAfter(box, " and orders");
    send();
    expect(onSend).toHaveBeenCalledWith({
      typed: "by orders\norders (raw) and orders",
      text:
        "[revenue](metric:sales.net_revenue) by [orders](metric:orders.count)\n" +
        "orders (raw) and [orders](metric:orders.count)",
    });
  });

  it("keeps a metric chip a chip when it is copied and pasted", () => {
    const { box, onSend, send } = show();
    typeIn(box, "What was revenue");
    fireEvent.click(screen.getByRole("option", { name: /^Gross revenue/ }));
    copyPasteAll(box);
    send();
    expect(onSend).toHaveBeenCalledWith({
      typed: "What was",
      text: "What was [revenue](metric:sales.gross_revenue)",
    });
  });

  it("starts a new line with Shift+Enter", () => {
    const { box, onSend, send } = show();
    typeIn(box, "First");
    fireEvent.keyDown(box, { key: "Enter", shiftKey: true });
    expect(onSend).not.toHaveBeenCalled();
    expect(box.querySelectorAll("p")).toHaveLength(2);
    send();
    expect(onSend).toHaveBeenCalledWith({ typed: "First", text: "First" });
  });

  it("offers Stop while the agent works, and Send beside it once there are words", () => {
    const onSend = vi.fn();
    const onStop = vi.fn();
    render(<AskBox placeholder="Add to your question…" onSend={onSend} onStop={onStop} />);
    expect(screen.queryByRole("button", { name: "Send" })).toBeNull();
    const box = screen.getByRole("textbox", { name: "Add to your question…" });
    typeIn(box, "By month, not week.");
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(onSend).toHaveBeenCalledWith({
      typed: "By month, not week.",
      text: "By month, not week.",
    });
    expect(screen.queryByRole("button", { name: "Send" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    expect(onStop).toHaveBeenCalledOnce();
  });
});

const COMPONENTS: readonly Mentionable[] = [
  { id: "net_revenue", title: "Net revenue" },
  { id: "by_week", title: "Revenue by week" },
  { id: "top_products", title: "Top products" },
];

/** An option's title, without the word for its kind under it. */
const titleOf = (option: HTMLElement): string | null | undefined =>
  option.querySelector(".font-medium")?.textContent;

function showOnApp() {
  const onSend = vi.fn();
  render(
    <MentionablesProvider value={COMPONENTS}>
      <AskBox placeholder="Ask a question…" onSend={onSend} />
    </MentionablesProvider>,
  );
  const box = screen.getByRole("textbox", { name: "Ask a question…" });
  const send = (): void => {
    fireEvent.keyDown(box, { key: "Enter" });
  };
  return { box, onSend, send };
}

describe("components in the ask box", () => {
  it("lists the open app's components after an @, narrowed by what is typed", () => {
    const { box } = showOnApp();
    typeIn(box, "Why did @");
    const menu = screen.getByRole("listbox", { name: "Things to mention" });
    // The app's components come first, before the pages anyone can name.
    expect(within(menu).getAllByRole("option").slice(0, 3).map(titleOf)).toEqual(
      COMPONENTS.map(({ title }) => title),
    );
    typeIn(box, "Why did @rev");
    const options = within(screen.getByRole("listbox")).getAllByRole("option");
    expect(options.map(titleOf)).toEqual(["Net revenue", "Revenue by week"]);
    expect(options[0]?.getAttribute("aria-selected")).toBe("true");
  });

  it("makes the component picked a chip, and sends it as a tag", async () => {
    const { box, onSend, send } = showOnApp();
    typeIn(box, "Why did @rev");
    fireEvent.keyDown(box, { key: "ArrowDown" });
    send();
    expect(onSend).not.toHaveBeenCalled();
    expect(screen.queryByRole("listbox")).toBeNull();
    await waitFor(() => {
      expect(box.querySelector('[data-component="by_week"]')?.textContent).toBe("@Revenue by week");
    });
    send();
    expect(onSend).toHaveBeenCalledWith({
      typed: "Why did",
      text: "Why did [Revenue by week](component:by_week)",
    });
  });

  it("keeps listing through the spaces of a title, and makes all that was typed the chip", async () => {
    const { box, onSend, send } = showOnApp();
    typeIn(box, "Why did @revenue ");
    const titles = (): (string | null | undefined)[] =>
      within(screen.getByRole("listbox")).getAllByRole("option").map(titleOf);
    expect(titles()).toEqual(["Revenue by week"]);
    typeIn(box, "Why did @revenue by w");
    expect(titles()).toEqual(["Revenue by week"]);
    send();
    await waitFor(() => {
      expect(box.querySelector('[data-component="by_week"]')?.textContent).toBe("@Revenue by week");
    });
    send();
    expect(onSend).toHaveBeenCalledWith({
      typed: "Why did",
      text: "Why did [Revenue by week](component:by_week)",
    });
  });

  it("closes once the words go on past any title, or a space follows the @", () => {
    const { box, onSend, send } = showOnApp();
    typeIn(box, "Why did @ ");
    expect(screen.queryByRole("listbox")).toBeNull();
    typeIn(box, "Why did @rev and more");
    expect(screen.queryByRole("listbox")).toBeNull();
    send();
    expect(onSend).toHaveBeenCalledWith({
      typed: "Why did @rev and more",
      text: "Why did @rev and more",
    });
  });

  it("keeps a component chip a chip when it is copied and pasted", async () => {
    const { box, onSend, send } = showOnApp();
    typeIn(box, "Why did @by w");
    send();
    await waitFor(() => {
      expect(box.querySelector('[data-component="by_week"]')).not.toBeNull();
    });
    copyPasteAll(box);
    send();
    expect(onSend).toHaveBeenCalledWith({
      typed: "Why did",
      text: "Why did [Revenue by week](component:by_week)",
    });
  });

  it("stays closed after Escape as the words go on", () => {
    const { box } = showOnApp();
    typeIn(box, "Why did @revenue");
    fireEvent.keyDown(box, { key: "Escape" });
    typeIn(box, "Why did @revenue by");
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("leaves an @ alone where there are no components, or none match", () => {
    const { box, onSend, send } = showOnApp();
    typeIn(box, "mail sam@acme.com or @nothing");
    expect(screen.queryByRole("listbox")).toBeNull();
    send();
    expect(onSend).toHaveBeenCalledWith({
      typed: "mail sam@acme.com or @nothing",
      text: "mail sam@acme.com or @nothing",
    });
  });
});

describe("a bar and a component together", () => {
  it("keeps the bar when a component is asked about too, and sends both", async () => {
    const onSend = vi.fn();
    const taken = vi.fn();
    const box = (about: About) => (
      <AskBox placeholder="Ask a question…" onSend={onSend} about={about} />
    );
    const { rerender } = render(box({ bar: APRIL_BAR, taken }));
    rerender(box({ component: { id: "by_week", title: "Revenue by week" }, taken }));
    const field = screen.getByRole("textbox", { name: "Ask a question…" });
    await waitFor(() => {
      expect(field.querySelector('[data-component="by_week"]')).not.toBeNull();
    });
    expect(screen.getByText(APRIL_BAR.label)).toBeDefined();
    fireEvent.keyDown(field, { key: "Enter" });
    expect(onSend).toHaveBeenCalledWith({
      text: "[Revenue by week](component:by_week)",
      bar: APRIL_BAR,
    });
  });
});

describe("a node selection and a component together", () => {
  it("keeps the node when a component is asked about too, and sends both", async () => {
    const onSend = vi.fn();
    const taken = vi.fn();
    const box = (about: About) => (
      <AskBox placeholder="Ask a question…" onSend={onSend} about={about} />
    );
    const { rerender } = render(box({ node: GROSS_SALES_NODE, taken }));
    rerender(box({ component: { id: "by_week", title: "Revenue by week" }, taken }));
    const field = screen.getByRole("textbox", { name: "Ask a question…" });
    await waitFor(() => {
      expect(field.querySelector('[data-component="by_week"]')).not.toBeNull();
    });
    expect(screen.getByText(GROSS_SALES_NODE.label)).toBeDefined();
    fireEvent.keyDown(field, { key: "Enter" });
    expect(onSend).toHaveBeenCalledWith({
      text: "[Revenue by week](component:by_week)",
      node: GROSS_SALES_NODE,
    });
  });

  it("replaces an attached bar chip when a node is selected", () => {
    const onSend = vi.fn();
    const taken = vi.fn();
    const box = (about: About) => (
      <AskBox placeholder="Ask a question…" onSend={onSend} about={about} />
    );
    const { rerender } = render(box({ bar: APRIL_BAR, taken }));
    expect(screen.getByText(APRIL_BAR.label)).toBeDefined();
    rerender(box({ node: GROSS_SALES_NODE, taken }));
    expect(screen.queryByText(APRIL_BAR.label)).toBeNull();
    expect(screen.getByText(GROSS_SALES_NODE.label)).toBeDefined();
    const field = screen.getByRole("textbox", { name: "Ask a question…" });
    typeIn(field, "Explain this drop");
    fireEvent.keyDown(field, { key: "Enter" });
    expect(onSend).toHaveBeenCalledWith({
      typed: "Explain this drop",
      text: "Explain this drop",
      node: GROSS_SALES_NODE,
    });
  });
});

describe("the person's question", () => {
  it("shows a component's tag as its title", () => {
    render(<PersonBubble>{"Why did [Revenue by week](component:by_week) dip?"}</PersonBubble>);
    expect(screen.getByText(/Why did/).textContent).toBe("Why did Revenue by week dip?");
  });

  it("shows a tag as its words", () => {
    render(
      <MetricsProvider value={METRICS}>
        <PersonBubble>{"How was [revenue](metric:sales.net_revenue) last week?"}</PersonBubble>
      </MetricsProvider>,
    );
    expect(screen.getByText(/How was/).textContent).toBe("How was revenue last week?");
    expect(screen.getByRole("button", { name: "revenue" }).getAttribute("data-metric")).toBe(
      "sales.net_revenue",
    );
  });
});
