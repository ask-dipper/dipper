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
    previewCheck: async () => (answers[asked++] ?? Promise.withResolvers<typeof check>()).promise,
    createAlert: async (input: object) => {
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
  expect(screen.queryByRole("button", { name: "Custom Opens chat" })).toBeNull();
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
    name: "Orders goes above 50",
    schedule: { every: "day", hour: 9 },
    check: {
      app: "reach",
      channel: "inbox",
      query: start.query,
      preset: { measure: "orders.count", comparison: "above", threshold: 50 },
    },
  });
  expect(button("Make alert").disabled).toBe(false);
});

it("sends to Inbox where no email is set up, and says why email can't be picked", async () => {
  const created = vi.fn();
  const api = {
    previewCheck: vi.fn(),
    createAlert: async (input: object) => {
      created(input);
      return Promise.reject(new ApiError("Stop here."));
    },
  };
  const off = "Email isn't set up for this Dipper.";
  render(
    <AlertForm
      api={api}
      start={{ ...start, emailOff: off }}
      app="reach"
      dataset="sales"
      onClose={() => undefined}
    />,
  );
  expect(screen.getByText(off)).toBeTruthy();
  for (const name of ["Email", "Both"]) {
    const choice = screen.getByRole("radio", { name });
    expect(choice.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(choice);
    expect(choice.getAttribute("aria-checked")).toBe("false");
  }
  fireEvent.change(screen.getByRole("textbox", { name: "Threshold" }), { target: { value: "50" } });
  fireEvent.click(screen.getByRole("button", { name: "Make alert" }));
  await screen.findByText("Stop here.");
  expect(created.mock.calls[0]?.[0]).toMatchObject({ check: { channel: "inbox" } });
});

it("drafts a custom alert without sending a message or submitting the form", () => {
  const ask = vi.fn();
  const askAbout = vi.fn();
  const onClose = vi.fn();
  const api = { previewCheck: vi.fn(), createAlert: vi.fn() };
  render(
    <PageChatProvider
      value={{
        conversations: [],
        ask,
        askAbout,
        open: () => undefined,
      }}
    >
      <AlertForm api={api} start={start} app="reach" dataset="sales" onClose={onClose} />
    </PageChatProvider>,
  );
  fireEvent.change(screen.getByRole("textbox", { name: "Threshold" }), { target: { value: "50" } });
  fireEvent.click(screen.getByRole("button", { name: "Custom Opens chat" }));
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(ask).not.toHaveBeenCalled();
  expect(askAbout).toHaveBeenCalledWith({
    draft:
      "Help me set a custom alert for orders.count (sales) on reach. Use the current filters and ask me about the condition and schedule before creating it.",
  });
  expect(api.previewCheck).not.toHaveBeenCalled();
  expect(api.createAlert).not.toHaveBeenCalled();
});

const FUNNEL = {
  query: { measures: ["visits.sessions", "visits.conversion_rate"] },
  measures: [
    { name: "visits.sessions", title: "Sessions" },
    { name: "visits.conversion_rate", title: "Conversion rate", format: "percent" },
  ],
};

function funnel(shows?: readonly string[]) {
  const previewed = vi.fn();
  const made = vi.fn();
  const api = {
    previewCheck: async (_query: object, preset: object) => {
      previewed(preset);
      const percent = { type: "number" as const, format: "percent" };
      return Promise.resolve({
        triggered: false,
        columns: [
          { name: "value", title: "value", ...percent },
          { name: "threshold", title: "threshold", ...percent },
        ],
        row: { value: 0.0249, threshold: 0.023 },
      });
    },
    createAlert: async (input: object) => {
      made(input);
      return Promise.reject(new ApiError("Not in this test."));
    },
  };
  const onClose = () => undefined;
  render(<AlertForm {...{ api, shows, onClose }} start={FUNNEL} app="funnel" dataset="visits" />);
  return { previewed, made };
}

const measure = () => screen.getByRole("combobox", { name: "Number" }).textContent;
const type = (value: string) => {
  fireEvent.change(screen.getByRole("textbox", { name: /^Threshold/u }), { target: { value } });
};
const press = (name: string) => {
  fireEvent.click(screen.getByRole("button", { name }));
};

it.each([
  [["visits.conversion_rate"], "Conversion rate"],
  // A table's first column is what it groups by, which no check can watch.
  [["visits.day", "visits.conversion_rate", "visits.sessions"], "Conversion rate"],
  [["visits.gone"], "Sessions"],
  [undefined, "Sessions"],
])("starts on what the card shows: %p", (shows, title) => {
  funnel(shows);
  expect(measure()).toContain(title);
});

it("takes a percent as it is read, and checks the fraction", async () => {
  const { previewed, made } = funnel(["visits.conversion_rate"]);
  expect(screen.getByText("%")).toBeTruthy();
  type("2.3");
  press("Preview");
  expect(await screen.findByText(/value 2\.5%, threshold 2\.3%/u)).toBeTruthy();
  const preset = { measure: "visits.conversion_rate", comparison: "above", threshold: 0.023 };
  expect(previewed).toHaveBeenCalledWith(preset);
  press("Make alert");
  await screen.findByRole("alert");
  expect(made.mock.calls[0]?.[0]).toMatchObject({
    name: "Conversion rate goes above 2.3%",
    check: { preset },
  });
});

it("says why it can't read a threshold, once the person moves on", () => {
  const { previewed } = funnel();
  type("8%");
  expect(screen.queryByText(/isn’t a percentage/u)).toBeNull();
  press("Preview");
  expect(screen.getByText(/^Sessions isn’t a percentage/u)).toBeTruthy();
  expect(previewed).not.toHaveBeenCalled();
  type("1,000");
  expect(screen.queryByText(/isn’t a percentage/u)).toBeNull();
  press("Preview");
  expect(previewed.mock.calls[0]?.[0]).toMatchObject({ threshold: 1000 });
});
