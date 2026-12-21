import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "bun:test";
import { CsvPreview } from "./csv-preview.tsx";

describe("CsvPreview", () => {
  it("counts a long file's rows with a thousands separator", () => {
    const rows = Array.from({ length: 1200 }, (_, index) => [String(index)]);

    render(<CsvPreview table={{ header: ["Units"], columns: ["Number"], rows, cells: {} }} />);

    expect(screen.getByText("1,200 data rows · 1 column · First 5 rows shown")).toBeDefined();
  });
});
