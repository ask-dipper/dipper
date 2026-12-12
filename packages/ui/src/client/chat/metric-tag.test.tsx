// A metric the agent names in an answer: highlighted words that open the metric's card, on hover
// with a mouse and on a tap without one, and plain words for a metric the person can't query.
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeAll, describe, expect, it, vi } from "bun:test";
import { spyOnGetter } from "../../../../../scripts/test/stubs.ts";
import { ACME_METRICS } from "../../../stories/sample-metrics.ts";
import { AgentAnswer, loadMarkdown } from "./messages.tsx";
import { MetricsProvider, metricsByName } from "../components/metric-card.tsx";

const METRICS = metricsByName(ACME_METRICS.metrics);
const TEXT =
  "[Net revenue](metric:sales.net_revenue) was **$18,314.40**, not [margin](metric:sales.secret).";

function answer(text = TEXT, streaming = false) {
  return render(
    <MetricsProvider value={METRICS}>
      <AgentAnswer text={text} streaming={streaming} />
    </MetricsProvider>,
  );
}

/** A screen that is touched, which has no hover. */
function touchScreen(): void {
  const ask = window.matchMedia.bind(window);
  vi.spyOn(window, "matchMedia").mockImplementation((query) => {
    const list = ask(query);
    spyOnGetter(list, "matches").mockReturnValue(query === "(hover: none)");
    return list;
  });
}

// An answer draws once the Markdown renderer has loaded, which the app leaves to the first one.
beforeAll(loadMarkdown);

describe("a metric tag", () => {
  it("highlights a metric the person can query and leaves the others as words", () => {
    answer();
    expect(screen.getByRole("article").textContent).toBe("Net revenue was $18,314.40, not margin.");
    expect(screen.getByRole("button", { name: "Net revenue" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "margin" })).toBeNull();
  });

  it("shows the metric's card on hover", async () => {
    answer();
    fireEvent.pointerEnter(screen.getByRole("button", { name: "Net revenue" }), {
      pointerType: "mouse",
    });
    const link = await screen.findByRole("link", { name: "Open in Metrics" });
    expect(link.getAttribute("href")).toBe("/metrics#sales.net_revenue");
    const description = ACME_METRICS.metrics.find(
      (metric) => metric.name === "sales.net_revenue",
    )?.description;
    if (description === undefined) {
      throw new Error("Missing the metric description.");
    }
    expect(document.body.textContent).toContain(description);
  });

  it("shows the card on a tap where nothing can hover", async () => {
    touchScreen();
    answer();
    fireEvent.click(screen.getByRole("button", { name: "Net revenue" }));
    expect(await screen.findByRole("link", { name: "Open in Metrics" })).toBeTruthy();
  });

  it("keeps a tag's words as text, whatever they hold", () => {
    answer('[<img src="https://evil.example/x"> a "b" & c](metric:sales.net_revenue)');
    expect(document.querySelector("img")).toBeNull();
    expect(screen.getByRole("article").textContent).toContain('a "b" & c');
  });
});
