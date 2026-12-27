import { fireEvent, render, screen, within } from "@testing-library/react";
import { expect, it } from "bun:test";
import { TableBody, TableRow, Table, TableCell } from "../../vendor/shadcn/table.tsx";
import { CellValue } from "./table-cell.tsx";
import type { Display } from "./table-display.ts";

const SMALL = "https://cdn.example.com/quilt.jpg?format=100w";
const LARGE = "https://cdn.example.com/quilt.jpg?format=1000w";
const column = {
  name: "products.image",
  title: "Image",
  shortTitle: "Image",
  type: "string",
} as const;

function openPicture(display: Display, large: string) {
  render(
    <Table>
      <TableBody>
        <TableRow>
          <TableCell>
            <CellValue
              display={display}
              row={{ "products.image": SMALL, "products.large": large }}
              column={column}
              name="Heritage quilt"
            >
              {SMALL}
            </CellValue>
          </TableCell>
        </TableRow>
      </TableBody>
    </Table>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Enlarge Heritage quilt" }));
  const popup = within(screen.getByRole("dialog", { name: "Heritage quilt" }));
  return popup.getByRole("img", { name: "Heritage quilt" }).getAttribute("src");
}

it("opens a table's picture in a popup, at the larger address its column names", () => {
  expect(openPicture({ show: "image", href: "products.large" }, LARGE)).toBe(LARGE);
});

it("opens the cell's own picture without a larger one", () => {
  expect(openPicture({ show: "image" }, LARGE)).toBe(SMALL);
});

it("never loads a larger picture from an address that isn't https", () => {
  expect(openPicture({ show: "image", href: "products.large" }, "http://cdn.example.com/q")).toBe(
    SMALL,
  );
});

it("closes the popup with a click on the picture or beside it", () => {
  openPicture({ show: "image" }, LARGE);
  fireEvent.click(screen.getByRole("img", { name: "Heritage quilt" }));
  expect(screen.queryByRole("dialog")).toBeNull();
});
