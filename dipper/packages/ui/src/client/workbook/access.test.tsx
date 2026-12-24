import type { Workbook } from "@dipper/core/browser";
import { act, renderHook } from "@testing-library/react";
import { expect, it } from "bun:test";
import type { Api } from "../api.ts";
import { fakeApi } from "../../../test/client/fake-api.ts";
import { ApiError } from "../response.ts";
import { NO_ACCESS, updateTracker, useSourceAccess } from "./access.ts";

const book = (value: number): Workbook => ({
  version: 1,
  revision: 1,
  sheets: [
    {
      id: "sales",
      name: "Sales",
      kind: "warehouse",
      source: { dataset: { measures: ["orders.net_sales"] }, layout: "flat" },
      placement: {
        rows: [],
        columns: [],
        preview: "0".repeat(64),
        refreshedAt: "2026-11-06T19:00:00.000Z",
      },
      cells: { A1: { value } },
    },
  ],
});

const CAN = {
  edit: true,
  setVisibility: false,
  setOwner: false,
  lock: false,
  archive: false,
  restore: false,
};

type Opened = Awaited<ReturnType<Api["getApp"]>>;

/** A page showing a book of sales, and a check of it that waits for the test's answer. */
function checking() {
  let shown = book(1);
  const answer = Promise.withResolvers<Opened>();
  const problems: string[] = [];
  const updates = updateTracker();
  const access = {
    app: "plan",
    api: { ...fakeApi({}), getApp: async () => answer.promise },
    updates,
    unavailable: ({ message }: { message: string }) => {
      problems.push(message);
    },
  };
  const snapshot = () => shown;
  const { result } = renderHook(() => useSourceAccess(access, snapshot));
  const settle = async (change: () => void) =>
    act(async () => {
      change();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  return {
    problems,
    updates,
    check: async () => result.current(),
    show: (value: number) => {
      shown = book(value);
    },
    answer: async (value: number) =>
      settle(() => {
        answer.resolve({ id: "plan", title: "Plan", layout: [], can: CAN, workbook: book(value) });
      }),
    refuse: async (error: Error) =>
      settle(() => {
        answer.reject(error);
      }),
  };
}

it("keeps the grid when its own refresh lands during a check, but refuses the copy that waited", async () => {
  const { problems, check, show, answer } = checking();
  const permission = check();
  show(2);
  await answer(2);
  expect(await permission).toBe(false);
  expect(problems).toEqual([]);
});

it("keeps the grid when the server has a refresh that the page is still reading", async () => {
  const { problems, updates, check, answer } = checking();
  updates.begin();
  const permission = check();
  await answer(2);
  expect(await permission).toBe(false);
  expect(problems).toEqual([]);
});

it("takes the grid away when someone else changed the source", async () => {
  const { problems, updates, check, answer } = checking();
  updates.begin();
  updates.end();
  const permission = check();
  await answer(2);
  expect(await permission).toBe(false);
  expect(problems).toHaveLength(1);
  expect(problems[0]).toStartWith("The source data changed.");
});

it("takes the grid away at once when access is denied, even during a refresh", async () => {
  const { problems, updates, check, refuse } = checking();
  updates.begin();
  const permission = check();
  await refuse(new ApiError("No.", { code: "restricted" }));
  expect(await permission).toBe(false);
  expect(problems).toEqual([NO_ACCESS.message]);
});
