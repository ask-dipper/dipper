import {
  createColumnHelper,
  flexRender,
  getCoreRowModel,
  getSortedRowModel,
  type SortingState,
  useReactTable,
} from "@tanstack/react-table";
import { ArrowDown, ArrowUp, Download } from "lucide-react";
import { useState } from "react";
import { type ProductRow, topProducts } from "@/data/sample";
import { formatValue } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Button, Card, CardTitle } from "@/ui/primitives";

const col = createColumnHelper<ProductRow>();
const num = { meta: { numeric: true } };

const columns = [
  col.accessor("product", { header: "Product" }),
  col.accessor("category", { header: "Category" }),
  col.accessor("netRevenue", { header: "Net revenue", cell: (c) => formatValue(c.getValue(), "currency"), ...num }),
  col.accessor("orders", { header: "Orders", cell: (c) => formatValue(c.getValue(), "number"), ...num }),
  col.accessor("aov", { header: "Avg order value", cell: (c) => formatValue(c.getValue(), "currency_cents"), ...num }),
  col.accessor("returnRate", { header: "Return rate", cell: (c) => formatValue(c.getValue(), "percent"), ...num }),
];

export function ProductsTable() {
  const [sorting, setSorting] = useState<SortingState>([{ id: "netRevenue", desc: true }]);
  const table = useReactTable({
    data: topProducts,
    columns,
    state: { sorting },
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
  });

  return (
    <Card className="flex min-w-0 flex-col gap-3 p-5">
      <CardTitle
        aside={
          <Button variant="ghost" size="sm">
            <Download /> CSV
          </Button>
        }
      >
        Top products
      </CardTitle>
      <div className="-mx-5 overflow-x-auto">
        <table className="w-full border-collapse text-[13px]">
          <thead>
            {table.getHeaderGroups().map((hg) => (
              <tr key={hg.id} className="border-b border-line">
                {hg.headers.map((h) => {
                  const numeric = Boolean(h.column.columnDef.meta);
                  const sorted = h.column.getIsSorted();
                  return (
                    <th
                      key={h.id}
                      aria-sort={sorted ? (sorted === "asc" ? "ascending" : "descending") : undefined}
                      className={cn("px-5 py-2 font-medium text-fg-3", numeric ? "text-right" : "text-left")}
                    >
                      <button
                        type="button"
                        onClick={h.column.getToggleSortingHandler()}
                        className={cn("inline-flex items-center gap-1 hover:text-fg", sorted && "text-fg")}
                      >
                        {flexRender(h.column.columnDef.header, h.getContext())}
                        {sorted === "asc" && <ArrowUp className="size-3.5" />}
                        {sorted === "desc" && <ArrowDown className="size-3.5" />}
                      </button>
                    </th>
                  );
                })}
              </tr>
            ))}
          </thead>
          <tbody>
            {table.getRowModel().rows.map((r) => (
              <tr key={r.id} className="border-b border-line-faint last:border-0 hover:bg-hover">
                {r.getVisibleCells().map((c) => (
                  <td
                    key={c.id}
                    className={cn(
                      "px-5 py-2.5",
                      c.column.columnDef.meta ? "text-right text-fg tabular-nums" : "text-fg",
                      c.column.id === "category" && "text-fg-2",
                      c.column.id === "product" && "font-medium",
                    )}
                  >
                    {flexRender(c.column.columnDef.cell, c.getContext())}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-[12px] text-fg-3">10 of 48 products · sorted by net revenue</p>
    </Card>
  );
}
