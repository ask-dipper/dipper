import { expect, it, vi } from "bun:test";
import { fireEvent, render, screen } from "@testing-library/react";
import { PageChatProvider } from "../../page-chat.ts";
import { ApiError } from "../../api.ts";
import { AlertForm } from "./form.tsx";

const start = {
  query: { measures: ["orders.count"] },
  measures: [{ name: "orders.count", title: "Orders" }],
};

it("previews again after a failure, and locks both buttons while it runs", async () => {
  const check = { triggered: true, columns: [], row: { triggered: true, value: 60 } };
  const answers = [Promise.withResolvers<typeof check>(), Promise.withResolvers<typeof check>()];
  let asked = 0;
  const created = vi.fn();
  const api = {
    previewAlert: async () => (answers[asked++] ?? Promise.withResolvers<typeof check>()).promise,
    createAlert: async (input: { channel?: string }) => {
      created(input);
      return Promise.reject(new ApiError("You have 25 alerts."));
    },
  };
  render(
    <AlertForm api={api} start={start} app="reach" dataset="sales" onClose={() => undefined} />,
  );
  const button = (name: string) => screen.getByRole<HTMLButtonElement>("button", { name });
  expect(screen.queryByText("Advanced")).toBeNull();
  expect(screen.queryByLabelText("Check SQL")).toBeNull();
  expect(screen.queryByLabelText("Cron expression")).toBeNull();
  expect(screen.queryByRole("button", { name: "Ask Dipper" })).toBeNull();
  expect(button("Preview").disabled).toBe(true);
  fireEvent.change(screen.getByRole("textbox", { name: "Threshold" }), { target: { value: "50" } });

  fireEvent.click(button("Preview"));
  expect(button("Preview").disabled && button("Make alert").disabled).toBe(true);
  answers[0]?.reject(new ApiError("Cube is down."));
  expect((await screen.findByRole("alert")).textContent).toBe("Cube is down.");

  fireEvent.click(button("Preview"));
  expect(screen.queryByRole("alert")).toBeNull();
  answers[1]?.resolve(check);
  expect(await screen.findByText(/^This would send now: .*60/)).toBeTruthy();

  expect(screen.getByRole("radio", { name: "Both" }).getAttribute("aria-checked")).toBe("true");
  fireEvent.click(screen.getByRole("radio", { name: "Inbox" }));
  fireEvent.click(button("Make alert"));
  expect((await screen.findByRole("alert")).textContent).toBe("You have 25 alerts.");
  expect(created).toHaveBeenCalledWith({
    app: "reach",
    channel: "inbox",
    name: "Orders goes above 50",
    query: start.query,
    preset: { measure: "orders.count", comparison: "above", threshold: 50 },
    schedule: { every: "day", hour: 9 },
  });
  expect(button("Make alert").disabled).toBe(false);
});

it("starts a custom alert in chat without submitting the form", () => {
  const messages: string[] = [];
  const onClose = vi.fn();
  const api = { previewAlert: vi.fn(), createAlert: vi.fn() };
  render(
    <PageChatProvider
      value={{
        conversations: [],
        ask: ({ text }) => {
          messages.push(text);
        },
        open: () => undefined,
      }}
    >
      <AlertForm api={api} start={start} app="reach" dataset="sales" onClose={onClose} />
    </PageChatProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Ask Dipper" }));
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(messages).toHaveLength(1);
  expect(messages[0]).toContain("orders.count in the sales dataset on reach");
  expect(messages[0]).toContain("ask me about the condition and schedule");
  expect(api.previewAlert).not.toHaveBeenCalled();
  expect(api.createAlert).not.toHaveBeenCalled();
});
