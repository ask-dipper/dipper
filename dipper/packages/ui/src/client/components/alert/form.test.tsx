import { expect, it } from "bun:test";
import { fireEvent, render, screen } from "@testing-library/react";
import { ApiError } from "../../api.ts";
import { AlertForm } from "./form.tsx";

it("previews again after a failure, and locks both buttons while it runs", async () => {
  const check = { triggered: true, columns: [], row: { triggered: true, value: 60 } };
  const answers = [Promise.withResolvers<typeof check>(), Promise.withResolvers<typeof check>()];
  let asked = 0;
  const api = {
    previewAlert: async () => (answers[asked++] ?? Promise.withResolvers<typeof check>()).promise,
    createAlert: async () => Promise.reject(new ApiError("You have 25 alerts.")),
  };
  const start = {
    query: { measures: ["orders.count"] },
    measures: [{ name: "orders.count", title: "Orders" }],
  };
  render(<AlertForm api={api} start={start} app="reach" />);
  const button = (name: string) => screen.getByRole<HTMLButtonElement>("button", { name });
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

  fireEvent.click(button("Make alert"));
  expect((await screen.findByRole("alert")).textContent).toBe("You have 25 alerts.");
  expect(button("Make alert").disabled).toBe(false);
});

it("takes a percent measure's threshold in percent, as the page shows it", async () => {
  const asked: unknown[] = [];
  const api = {
    previewAlert: async (_query: unknown, check: unknown) => {
      asked.push(check);
      const row = { triggered: true, value: 0.0283456, threshold: 0.03 };
      return Promise.resolve({ triggered: true, columns: [], row });
    },
    createAlert: async () => Promise.reject(new ApiError("Not here.")),
  };
  const start = {
    query: { measures: ["orders.rate"] },
    measures: [{ name: "orders.rate", title: "Conversion rate", format: "percent" }],
  };
  render(<AlertForm api={api} start={start} app="reach" />);
  const type = (value: string) =>
    fireEvent.change(screen.getByRole("textbox", { name: "Threshold" }), { target: { value } });
  const name = () => screen.getByRole<HTMLInputElement>("textbox", { name: "Name" }).value;
  type("2.5%");
  expect(name()).toBe("Conversion rate goes above 2.5%");
  type("3");
  expect(name()).toBe("Conversion rate goes above 3%");

  fireEvent.click(screen.getByRole("button", { name: "Preview" }));
  await screen.findByText("This would send now: value 2.835%, threshold 3%.");
  expect(asked).toEqual([
    { preset: { measure: "orders.rate", comparison: "above", threshold: 0.03 } },
  ]);
});
