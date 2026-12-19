import type { Meta, StoryObj } from "@storybook/react-vite";
import { ChevronDownIcon } from "lucide-react";
import { useState } from "react";
import { PILL, PillName } from "../inputs/fields.tsx";

const segments = ["Returning customers", "High value", "Full price"];
const sales = "Sales totals";
const volume = "Order counts";
const action = "rounded-control px-2 py-1 text-sm font-medium hover:bg-hover disabled:text-fg-3 disabled:opacity-60";

function summary(values: string[]) {
  return values.length === 0 ? "All orders" : values.join(" + ");
}

function toggle(values: string[], value: string) {
  return values.includes(value) ? values.filter((item) => item !== value) : [...values, value];
}

function FilterCoverage({ editor }: { editor: boolean }) {
  const [defaults, setDefaults] = useState(["Returning customers"]);
  const [selected, setSelected] = useState(defaults);
  const [connections, setConnections] = useState([sales, volume]);
  const [open, setOpen] = useState(editor);
  const [inspect, setInspect] = useState(!editor);
  const fraction = (name: string) => connections.includes(name) ? selected.reduce((share, segment) => share * (segment === "High value" ? 0.25 : 0.5), 1) : 1;
  const revenue = 96000 * fraction(sales);
  const cards = [
    { name: "Revenue", value: `$${revenue.toLocaleString("en-US")}`, source: sales },
    { name: "Orders", value: (2400 * fraction(volume)).toLocaleString("en-US"), source: volume },
    { name: "Ad spend", value: "$12,000", source: "Ad costs" },
    { name: "Revenue per ad dollar", value: `$${(revenue / 12000).toFixed(2)}`, source: sales, partial: true },
  ];
  const count = cards.filter((card) => connections.includes(card.source)).length;
  return (
    <main className="min-h-screen bg-background p-5 text-foreground sm:p-10">
      <div className="mx-auto max-w-5xl">
        <h1 className="mb-4 text-xl font-semibold">Sales overview</h1>
        <div className="flex flex-wrap items-center gap-2">
          <button className={PILL} aria-expanded={open} onClick={() =>{  setOpen(!open); }}>
            <PillName>Segments</PillName>{selected.length > 1 ? `${String(selected.length)} selected` : summary(selected)}<ChevronDownIcon size={14}/>
          </button>
          <button className={action} aria-pressed={inspect} onClick={() =>{  setInspect(!inspect); }}>{inspect ? "Hide coverage" : `Applies to ${String(count)} of 4 cards`}</button>
          <button className={action} disabled={summary(selected) === summary(defaults)} onClick={() =>{  setSelected(defaults); }}>Reset to default</button>
        </div>
        <div className="mt-3 flex flex-col items-start gap-5 md:flex-row">
          {open && <section className="w-full rounded-xl border bg-popover p-4 text-sm shadow-pop md:w-72 md:shrink-0">
            <h2 className="font-medium">Orders</h2>
            <p className="mb-2 text-xs text-fg-3">Match all selected segments.</p>
            {segments.map((segment) => <label key={segment} className="flex items-center gap-2 py-2"><input type="checkbox" checked={selected.includes(segment)} onChange={() =>{  setSelected(toggle(selected,segment)); }}/>{segment}</label>)}
            <button className={action} onClick={() =>{  setSelected([]); }}>Clear selection</button>
            <p className="mt-3 border-t pt-3 text-xs text-fg-3" role="status">Default: {summary(defaults)}</p>
            {editor && <>
              <button className={action} disabled={summary(selected) === summary(defaults)} onClick={() =>{  setDefaults(selected); }}>Set as app default</button>
              <h2 className="mt-3 border-t pt-3 font-medium">Connected datasets</h2>
              {[sales,volume].map((source) => <label key={source} className="flex items-center gap-2 py-2"><input type="checkbox" checked={connections.includes(source)} onChange={() => {setConnections(toggle(connections,source)); setInspect(true);}}/>{source}</label>)}
              <p className="text-xs text-fg-3">Ad costs uses the Ads cube, not Orders.</p>
            </>}
          </section>}
          <div className="w-full min-w-0 flex-1">
            {inspect && <p className="mb-3 text-sm text-fg-3" role="status">Segments apply to {count} of 4 cards.</p>}
            <div className="grid gap-3 sm:grid-cols-2">
              {cards.map((card) => {
                const affected = connections.includes(card.source);
                return <article key={card.name} className={`rounded-xl border bg-card p-5 ${inspect && affected ? "ring-2 ring-ring" : ""}`}>
                  <h2 className="text-sm text-fg-3">{card.name}</h2>
                  <p className="my-2 text-3xl font-semibold tabular-nums">{card.value}</p>
                  {inspect && <p className="text-xs text-fg-3">{affected ? card.partial === true ? "Only revenue changes. Ad spend stays fixed." : `Connected via ${card.source}` : "Not connected"}</p>}
                </article>;
              })}
            </div>
          </div>
        </div>
      </div>
    </main>
  );
}

const meta = { title: "Prototypes/Filter coverage", component: FilterCoverage, parameters: { layout: "fullscreen" } } satisfies Meta<typeof FilterCoverage>;
export default meta;
type Story = StoryObj<typeof meta>;
export const Viewer: Story = { args: { editor: false } };
export const Editor: Story = { args: { editor: true } };
