// @vitest-environment happy-dom
// The copy button under an answer: what it puts on the clipboard, and what it says after.
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { copiedText, CopyAnswer } from "./copy-answer.tsx";

afterEach(() => {
  vi.restoreAllMocks();
});

function clipboard(fails = false) {
  return vi
    .spyOn(navigator.clipboard, "writeText")
    .mockImplementation(async () => (fails ? Promise.reject(new Error("denied")) : undefined));
}

describe("an answer's copied text", () => {
  it("names each tag by its words and keeps the Markdown", () => {
    const answer = [
      "**[Net revenue](metric:sales.net_revenue)** was [$41,200](value:q3f9a1/0/sales.net_revenue).",
      "",
      "- See [Sales](app:sales) and [the trend](component:sales-trend).",
      "- More in the [docs](https://example.com/docs).",
    ].join("\n");
    expect(copiedText(answer)).toBe(
      [
        "**Net revenue** was $41,200.",
        "",
        "- See Sales and the trend.",
        "- More in the [docs](https://example.com/docs).",
      ].join("\n"),
    );
  });
});

describe("an answer's copy button", () => {
  it("copies the answer and says so for a moment", async () => {
    const writeText = clipboard();
    render(<CopyAnswer text="Up 4% on [Sales](app:sales)." />);
    fireEvent.click(screen.getByRole("button", { name: "Copy answer" }));
    expect(await screen.findByRole("button", { name: "Copied" })).toBeTruthy();
    expect(writeText).toHaveBeenCalledWith("Up 4% on Sales.");
    await waitFor(
      () => {
        expect(screen.getByRole("button", { name: "Copy answer" })).toBeTruthy();
      },
      { timeout: 3000 },
    );
  });

  it("says when the browser won't copy", async () => {
    clipboard(true);
    render(<CopyAnswer text="Up 4%." />);
    fireEvent.click(screen.getByRole("button", { name: "Copy answer" }));
    expect(await screen.findByRole("button", { name: "Couldn’t copy" })).toBeTruthy();
  });
});
