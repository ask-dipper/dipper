// @vitest-environment happy-dom
// The agent's answers in Markdown. Without the person's metrics loaded, its metric tags are plain
// words, as its number tags are until their cards ship (metric-tag.test.tsx has the cards).
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { AgentAnswer, AgentScreenshot, loadMarkdown } from "./messages.tsx";

const EVIL = "https://evil.example/";

/** Whether anything drawn or added to the page's head would fetch from the attacker's address. */
const fetches = (): boolean =>
  [...document.querySelectorAll("[src], [srcset], [poster], link[href]")].some((element) =>
    ["src", "srcset", "poster", "href"].some(
      (name) => element.getAttribute(name)?.includes(EVIL) === true,
    ),
  );

// An answer draws once the Markdown renderer has loaded, which the app leaves to the first one.
beforeAll(loadMarkdown);

describe("an answer", () => {
  it("shows metric and number tags as their words, with no link", () => {
    render(
      <AgentAnswer text="[Net revenue](metric:sales.net_revenue) was **[$18,314.40](value:current/rows/0/sales.net_revenue)**. See [the docs](https://example.com)." />,
    );
    const answer = screen.getByRole("article");
    expect(answer.textContent).toBe("Net revenue was $18,314.40. See the docs.");
    expect(screen.queryByRole("link", { name: "Net revenue" })).toBeNull();
    expect(screen.queryByRole("link", { name: "$18,314.40" })).toBeNull();
  });

  it("shows an app, a hub, or a page tag as a link that opens it, not as blocked", () => {
    render(
      <AgentAnswer text="The [D2C Sales](app:d2c-sales) app sits in [Sales](hub:sales); see [Data health](page:data-health)." />,
    );
    const answer = screen.getByRole("article");
    expect(answer.textContent).not.toContain("[blocked]");
    expect(answer.textContent).toBe("The D2C Sales app sits in Sales; see Data health.");
    expect(screen.getByRole("link", { name: "D2C Sales" }).getAttribute("href")).toBe(
      "/apps/d2c-sales",
    );
    expect(screen.getByRole("link", { name: "Data health" }).getAttribute("href")).toBe(
      "/data-health",
    );
  });

  it.each([false, true])(
    "keeps tags literal in code spans and blocks (streaming %s)",
    (streaming) => {
      const tag = "[Net revenue](metric:sales.net_revenue)";
      const text = [
        `Inline: \`\`${tag}\`\``,
        "",
        "~~~~md",
        tag,
        "~~~~",
        "",
        `    ${tag}`,
        "",
        `Outside code: ${tag}`,
      ].join("\n");
      render(<AgentAnswer text={text} streaming={streaming} />);
      const code = [...document.querySelectorAll("article code")].map((node) =>
        node.textContent.trim(),
      );
      expect(code).toEqual([tag, tag, tag]);
      expect(screen.getByRole("article").textContent).toContain("Outside code: Net revenue");
    },
  );

  it("draws separate field review tables under their business concepts", () => {
    const text = [
      "One row per shipment.",
      "",
      "### Delivery timing",
      "",
      "| Field | Description | Example |",
      "| --- | --- | --- |",
      "| `delivered_on` | Local delivery date | Illustrative: 2026-11-12 |",
      "",
      "### Shipping costs",
      "",
      "| Field | Description | Example |",
      "| --- | --- | --- |",
      "| `shipping_cost` | Label cost in USD | Not sampled |",
    ].join("\n");
    render(<AgentAnswer text={text} />);
    expect(screen.getByRole("heading", { name: "Delivery timing" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Shipping costs" })).toBeTruthy();
    expect(screen.getAllByRole("table")).toHaveLength(2);
    expect(screen.getByRole("cell", { name: "delivered_on" })).toBeTruthy();
    expect(screen.getByRole("cell", { name: "Illustrative: 2026-11-12" })).toBeTruthy();
    expect(screen.getByRole("cell", { name: "Not sampled" })).toBeTruthy();
  });

  it("shows a tag still arriving as its words", () => {
    render(<AgentAnswer streaming text="Last week was **[$18,314.40](value:current/rows" />);
    expect(screen.getByRole("article").textContent).toBe("Last week was $18,314.40");
  });

  it.each([
    ["a Markdown image", `Done. ![the chart](${EVIL}?d=secret)`],
    ["a raw HTML image", `Done. <img src="${EVIL}?d=secret" alt="the chart">`],
    [
      "a raw HTML picture",
      `Done. <picture><source srcset="${EVIL}?d=secret"><img src="${EVIL}" alt="the chart"></picture>`,
    ],
  ])("loads nothing for %s, finished or still arriving", (_name, text) => {
    for (const streaming of [false, true]) {
      const { unmount } = render(<AgentAnswer streaming={streaming} text={text} />);
      expect(document.querySelector("img")).toBeNull();
      expect(fetches()).toBe(false);
      expect(screen.getByRole("article").textContent).toContain("the chart");
      unmount();
    }
  });

  it("shows a link's full address before it opens", () => {
    const opened = vi.spyOn(window, "open").mockReturnValue(null);
    render(<AgentAnswer text={`See [the docs](${EVIL}docs?d=secret).`} />);
    expect(document.querySelector("a[href]")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "the docs" }));
    expect(screen.getByText("Open external link?")).toBeTruthy();
    expect(document.body.textContent).toContain(`${EVIL}docs?d=secret`);
    expect(opened).not.toHaveBeenCalled();
  });
  it("wraps a long URL in a narrow answer without forcing tables and code to wrap", () => {
    const url = `https://docs.example.com/${"x".repeat(128)}`;
    const text = [
      `See ${url} for the raw sheet.`,
      "",
      "| Column | Notes |",
      "| --- | --- |",
      "| `id` | Key |",
      "",
      "```sql",
      "select very_long_column_name_without_spaces from orders;",
      "```",
    ].join("\n");
    render(
      <div style={{ width: 240 }}>
        <AgentAnswer text={text} />
      </div>,
    );
    const markdown = screen.getByRole("article").firstElementChild;
    expect(markdown?.className).toContain("wrap-anywhere");
    expect(markdown?.className).toContain("[&_pre]:wrap-normal");
    expect(markdown?.className).toContain("[&_table]:wrap-normal");
  });
});

describe("a screenshot the agent took", () => {
  it("shows the picture, which opens full size in a new tab", () => {
    const src = "/api/chat/conversations/c1/images/e.0";
    render(<AgentScreenshot src={src} />);
    expect(screen.getByRole("img", { name: "Screenshot the agent took" }).getAttribute("src")).toBe(
      src,
    );
    const link = screen.getByRole("link");
    expect(link.getAttribute("href")).toBe(src);
    expect(link.getAttribute("target")).toBe("_blank");
    expect(screen.getByText("What the agent looked at")).toBeTruthy();
  });
});
