import type { CustomReview } from "@dipper/core/browser";
import { render, screen } from "@testing-library/react";
import { expect, it } from "bun:test";
import { CustomReviewSection } from "./custom-review.tsx";

const NONE = { added: [], removed: [], unchanged: [] };
const review = (migrations: CustomReview["migrations"]): CustomReview => ({
  files: [],
  capabilities: {
    datasets: NONE,
    queries: NONE,
    preferences: "unchanged",
    tables: NONE,
    functions: NONE,
    actions: NONE,
    hasAdditions: false,
    hasChanges: false,
  },
  migrations,
  checks: [],
  tables: [],
});

const SAVES = { name: "Changes to what it saves" };

it("draws no empty list when a table's only change is one a publish refuses", () => {
  // The draft's own problems, at the top of Review, say what was refused.
  render(
    <CustomReviewSection
      review={review({ ok: false, changes: [], problems: ["orders drops the column note."] })}
    />,
  );
  expect(screen.queryByRole("region", SAVES)).toBeNull();
});

it("lists what a publish changes in the app's tables", () => {
  const change = { kind: "add_table" as const, table: "orders", detail: "New table." };
  render(<CustomReviewSection review={review({ ok: true, changes: [change], problems: [] })} />);
  expect(screen.getByRole("region", SAVES).textContent).toContain("orders — New table.");
});
