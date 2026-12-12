import { expect, it } from "bun:test";
import { inputLabel } from "./label.ts";

it("uses the label the app's file gives", () => {
  expect(inputLabel("range", { type: "date_range", label: "Order date" })).toBe("Order date");
});

it("calls a date range with no label Dates", () => {
  expect(inputLabel("range", { type: "date_range" })).toBe("Dates");
});

it("turns the name of any other input with no label into words", () => {
  expect(inputLabel("sales_channel", { type: "select", options: ["web"] })).toBe("Sales channel");
  expect(inputLabel("min-orders", { type: "number" })).toBe("Min orders");
});
