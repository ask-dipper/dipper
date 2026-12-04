// @vitest-environment happy-dom
// Thumbs under an answer: the box says where the rating goes before anything is sent.
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { FeedbackProvider, type FeedbackTools } from "./feedback-tools.ts";
import { AnswerFeedback } from "./feedback.tsx";

function show(tools: FeedbackTools) {
  return render(
    <FeedbackProvider value={tools}>
      <AnswerFeedback answer={1} text="Up 4%." />
    </FeedbackProvider>,
  );
}

describe("an answer's thumbs", () => {
  it("say where the rating goes, and send nothing until the person does", async () => {
    const rate = vi.fn(async () => Promise.resolve());
    show({ ratings: new Map(), rate });
    fireEvent.click(screen.getByRole("button", { name: "Bad answer" }));
    expect(await screen.findByText(/this conversation with the Dipper team/)).toBeTruthy();
    expect(rate).not.toHaveBeenCalled();
    fireEvent.change(screen.getByRole("textbox", { name: "Comment (optional)" }), {
      target: { value: "Orders, not units." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => {
      expect(rate).toHaveBeenCalledWith(1, "down", "Orders, not units.");
    });
    await waitFor(() => {
      expect(screen.queryByRole("button", { name: "Send" })).toBeNull();
    });
  });

  it("sends the rating only once while it is pending", async () => {
    const rate = vi.fn(async () => new Promise<void>(() => undefined));
    show({ ratings: new Map(), rate });
    fireEvent.click(screen.getByRole("button", { name: "Good answer" }));
    const form = (await screen.findByRole("button", { name: "Send" })).closest("form");
    if (form === null) {
      throw new Error("Missing feedback form.");
    }
    fireEvent.submit(form);
    fireEvent.submit(form);
    expect(rate).toHaveBeenCalledOnce();
  });

  it("will not send again if the feedback box is reopened while sending", async () => {
    const rate = vi.fn(async () => new Promise<void>(() => undefined));
    show({ ratings: new Map(), rate });
    const thumbs = screen.getByRole("button", { name: "Good answer" });
    fireEvent.click(thumbs);
    fireEvent.click(await screen.findByRole("button", { name: "Send" }));
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    await waitFor(() => {
      expect(screen.queryByRole("button", { name: "Send" })).toBeNull();
    });
    fireEvent.click(thumbs);
    const send = await screen.findByRole<HTMLButtonElement>("button", { name: "Send" });
    expect(send.disabled).toBe(true);
    fireEvent.click(send);
    expect(rate).toHaveBeenCalledOnce();
  });

  it("show the rating the person sent", () => {
    show({ ratings: new Map([[1, "up"]]), rate: async () => Promise.resolve() });
    expect(screen.getByRole("button", { name: "Good answer" }).getAttribute("aria-pressed")).toBe(
      "true",
    );
    expect(screen.getByRole("button", { name: "Bad answer" }).getAttribute("aria-pressed")).toBe(
      "false",
    );
  });

  it("keep the box open and say so when the rating doesn't send", async () => {
    show({ ratings: new Map(), rate: async () => Promise.reject(new Error("offline")) });
    fireEvent.click(screen.getByRole("button", { name: "Good answer" }));
    fireEvent.click(await screen.findByRole("button", { name: "Send" }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Send" })).toBeTruthy();
  });

  it("aren't offered where a rating can't be sent, though the answer still copies", () => {
    show({ ratings: new Map() });
    expect(
      screen.getAllByRole("button").map((button) => button.getAttribute("aria-label")),
    ).toEqual(["Copy answer"]);
  });

  it("sit beside the copy button", () => {
    show({ ratings: new Map(), rate: async () => Promise.resolve() });
    expect(
      screen.getAllByRole("button").map((button) => button.getAttribute("aria-label")),
    ).toEqual(["Copy answer", "Good answer", "Bad answer"]);
  });
});
