// The BI developer's part of the Monday: one card with three versions, a
// dashboard, a spreadsheet, and a custom tool, each made from something a person asked for. The
// row at the card's foot switches between them, the same way the first card's questions do.
import { ChartLineIcon, CheckIcon, PackageIcon, SheetIcon, type LucideIcon } from "lucide-react";
import { useId, useState, type ReactNode } from "react";
import { cn } from "./cn.ts";
import { BarList, ChartHead, LineChart } from "./charts.tsx";
import {
  FORECAST,
  REFUNDS_BY_CHANNEL,
  STOCK,
  WEEKS,
  formatThousands,
  formatWholeMoney,
} from "./data.ts";
import { Asked, CARD, FOCUS, H2, Ledes, Scene, Suggestions } from "./parts.tsx";
import { Signed } from "./team.tsx";

const GROWTH = `${String(FORECAST.growth)}%`;

function Title({
  icon: Icon,
  children,
  note,
}: {
  readonly icon: LucideIcon;
  readonly children: ReactNode;
  readonly note: string;
}): ReactNode {
  return (
    <div className="mt-6 flex items-center gap-3">
      <span className="grid size-9 shrink-0 place-items-center rounded-control bg-sunken text-fg-2">
        <Icon aria-hidden="true" className="size-4" />
      </span>
      <div className="flex min-w-0 flex-col">
        <span className="text-[18px] leading-tight font-semibold tracking-[-0.02em]">
          {children}
        </span>
        <span className="text-[12.5px] text-fg-3">{note}</span>
      </div>
    </div>
  );
}

/** Publishing happens once. The button stays focusable afterward, so focus doesn't drop. */
function PublishButton({
  published,
  onPublish,
}: {
  readonly published: boolean;
  readonly onPublish: () => void;
}): ReactNode {
  return (
    <button
      type="button"
      aria-disabled={published}
      onClick={() => {
        if (!published) {
          onPublish();
        }
      }}
      className={cn(
        "inline-flex h-9 items-center gap-1.5 rounded-full border px-4 text-[13px] font-semibold transition-colors duration-150",
        FOCUS,
        published
          ? "cursor-default border-line-faint text-fg-2"
          : "border-line-strong hover:bg-hover",
      )}
    >
      {published ? (
        <>
          <CheckIcon aria-hidden="true" className="size-4 text-good" />
          Published
        </>
      ) : (
        "Publish"
      )}
    </button>
  );
}

function DashboardPanel(): ReactNode {
  const [published, setPublished] = useState(false);
  return (
    <div>
      <Asked who="Priya, growth lead">
        Can you add last week’s refunds by channel under the revenue chart?
      </Asked>
      <Title icon={ChartLineIcon} note="Dashboard">
        Weekly sales
      </Title>
      <div className="mt-6">
        <ChartHead title="Net revenue by week" legend={["This year", "Last year"]} />
        <LineChart
          points={WEEKS}
          format={formatThousands}
          label="Net revenue by week"
          height={150}
        />
      </div>
      <div
        className={cn(
          "mt-5 rounded-control p-4 outline-2 transition-[outline-color] duration-150",
          published ? "outline-transparent" : "outline-line-strong outline-dashed",
        )}
      >
        <p className="mb-4 flex items-center gap-2 text-[13px] font-semibold">
          Refunds by channel, last week
          <span
            className={cn(
              "rounded-full px-2 py-0.5 text-[11px] font-semibold",
              published ? "bg-good-bg text-good" : "bg-info-bg text-info",
            )}
          >
            {published ? "Published" : "Draft"}
          </span>
        </p>
        <BarList
          rows={REFUNDS_BY_CHANNEL}
          format={formatWholeMoney}
          label="Refunds by channel, last week"
          labelWidth="4.5rem"
          thin
        />
      </div>
      <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
        <span role="status" className="text-[13px] text-fg-2">
          {published
            ? "Published. Everyone who can open Weekly sales sees it now."
            : "Editors see the draft until you publish it."}
        </span>
        <PublishButton
          published={published}
          onPublish={() => {
            setPublished(true);
          }}
        />
      </div>
    </div>
  );
}

interface SheetRow {
  readonly month: string;
  readonly value: number;
  readonly growth: number | null;
  readonly live: boolean;
}

/** The store's months, then each forecast month growing on the one before. */
function forecastRows(): readonly SheetRow[] {
  const rows: SheetRow[] = [];
  let last: number | null = null;
  for (const actual of FORECAST.actuals) {
    const growth = last === null || last === 0 ? null : (actual.value / last - 1) * 100;
    rows.push({ month: actual.month, value: actual.value, growth, live: true });
    last = actual.value;
  }
  for (const month of FORECAST.months) {
    if (last === null) {
      break;
    }
    const value: number = last * (1 + FORECAST.growth / 100);
    rows.push({ month, value, growth: FORECAST.growth, live: false });
    last = value;
  }
  return rows;
}

const CELL = "border-b border-r border-line-faint px-3 py-2 font-normal";
const HEAD =
  "border-b border-r border-line-faint bg-sunken px-3 py-1.5 text-[11px] font-semibold text-fg-3";

function SheetLine({ row, at }: { readonly row: SheetRow; readonly at: number }): ReactNode {
  return (
    <tr>
      <td aria-hidden="true" className={cn(HEAD, "w-8 text-center")}>
        {at}
      </td>
      <th scope="row" className={cn(CELL, "text-left")}>
        {row.month}
      </th>
      <td className={cn(CELL, "text-right")}>{formatWholeMoney(Math.round(row.value))}</td>
      <td
        className={cn(CELL, "text-right", !row.live && "bg-water/10 font-semibold text-water-deep")}
      >
        {row.growth === null ? "" : `${row.growth.toFixed(1)}%`}
      </td>
    </tr>
  );
}

/** The tabs along the foot of the sheet. Actuals comes from the store; Forecast is the open one. */
function SheetTabs(): ReactNode {
  return (
    <div aria-hidden="true" className="flex items-center gap-1 bg-sunken px-2 py-1.5 text-[12.5px]">
      <span className="flex items-center gap-1.5 rounded-[6px] px-2.5 py-1 text-fg-2">
        <span className="size-1.5 rounded-full bg-good" />
        Actuals
      </span>
      <span className="rounded-[6px] bg-card px-2.5 py-1 font-semibold shadow-card">Forecast</span>
    </div>
  );
}

function SpreadsheetPanel(): ReactNode {
  const rows = forecastRows();
  return (
    <div>
      <Asked who="Sam, founder">
        What would revenue look like through June if it grew {GROWTH} a month from March?
      </Asked>
      <Title icon={SheetIcon} note="Spreadsheet">
        Spring forecast
      </Title>
      <div className="mt-6 overflow-hidden rounded-control border border-line-faint">
        <div
          aria-hidden="true"
          className="flex items-center gap-3 border-b border-line-faint px-3 py-2 text-[13px]"
        >
          <span className="w-7 font-semibold text-fg-3">C4</span>
          <span className="font-semibold text-fg-3 italic">fx</span>
          <span className="tabular-nums">{GROWTH}</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-[13px] tabular-nums">
            <caption className="sr-only">
              Spring forecast. January and February come from the store, and March to June grow{" "}
              {GROWTH} a month.
            </caption>
            <thead>
              <tr aria-hidden="true">
                <td className={cn(HEAD, "w-8")} />
                <td className={cn(HEAD, "text-left")}>A</td>
                <td className={cn(HEAD, "text-right")}>B</td>
                <td className={cn(HEAD, "text-right")}>C</td>
              </tr>
              <tr className="[&>th]:font-semibold">
                <td aria-hidden="true" className={cn(HEAD, "w-8 text-center")}>
                  1
                </td>
                <th scope="col" className={cn(CELL, "text-left")}>
                  Month
                </th>
                <th scope="col" className={cn(CELL, "text-right")}>
                  Net revenue
                </th>
                <th scope="col" className={cn(CELL, "text-right")}>
                  Growth
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row, index) => (
                <SheetLine key={row.month} row={row} at={index + 2} />
              ))}
            </tbody>
          </table>
        </div>
        <SheetTabs />
      </div>
      <p className="mt-4 text-[12.5px] leading-relaxed text-pretty text-fg-2">
        Refresh the Actuals tab for your latest sales, and the forecast recalculates on its own.
      </p>
    </div>
  );
}

type Stock = "now" | "soon" | "fine";

function stockState(weeksLeft: number, lead: number): Stock {
  if (weeksLeft < lead) {
    return "now";
  }
  return weeksLeft < lead + 3 ? "soon" : "fine";
}

const STOCK_LOOK: Readonly<Record<Stock, { readonly text: string; readonly tone: string }>> = {
  now: { text: "Order now", tone: "bg-bad-bg text-bad" },
  soon: { text: "Order soon", tone: "bg-warning-bg text-warning" },
  fine: { text: "Enough stock", tone: "bg-sunken text-fg-2" },
};

/** A range slider in Dipper's colors: a track that shows against the panel, and a water-blue thumb. */
const SLIDER = cn(
  "mt-1 h-6 w-full cursor-pointer appearance-none bg-transparent",
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
  "[&::-webkit-slider-runnable-track]:h-1.5 [&::-webkit-slider-runnable-track]:rounded-full [&::-webkit-slider-runnable-track]:bg-fg-3",
  "[&::-webkit-slider-thumb]:-mt-[5px] [&::-webkit-slider-thumb]:size-4 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:border-2 [&::-webkit-slider-thumb]:border-card [&::-webkit-slider-thumb]:bg-water",
  "[&::-moz-range-track]:h-1.5 [&::-moz-range-track]:rounded-full [&::-moz-range-track]:bg-fg-3",
  "[&::-moz-range-thumb]:size-4 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-2 [&::-moz-range-thumb]:border-card [&::-moz-range-thumb]:bg-water",
);

/** What to order at this lead time, in a sentence a screen reader can announce. */
function toOrder(lead: number): string {
  const now = STOCK.filter((item) => stockState(item.onHand / item.perWeek, lead) === "now");
  return now.length === 0
    ? "Nothing needs ordering now."
    : `Order now: ${now.map((item) => item.name).join(", ")}.`;
}

function ToolPanel(): ReactNode {
  const [lead, setLead] = useState(4);
  const sliderId = useId();
  return (
    <div>
      <Asked who="Jordan, operations">Can you make me a tool that tells me what to reorder?</Asked>
      <Title icon={PackageIcon} note="Custom tool">
        Reorder planner
      </Title>
      <div className="mt-6 rounded-control bg-sunken px-4 pt-3.5 pb-2">
        <div className="flex items-center justify-between gap-4 text-[13px]">
          <label htmlFor={sliderId} className="font-semibold">
            Time for stock to arrive
          </label>
          <span className="tabular-nums">{lead} weeks</span>
        </div>
        <input
          id={sliderId}
          type="range"
          min={2}
          max={12}
          value={lead}
          aria-valuetext={`${String(lead)} weeks`}
          onChange={(event) => {
            setLead(Number(event.target.value));
          }}
          className={SLIDER}
        />
      </div>
      <p role="status" className="sr-only">
        {toOrder(lead)}
      </p>
      <ul className="mt-4 flex flex-col divide-y divide-line-faint">
        {STOCK.map((item) => {
          const weeksLeft = item.onHand / item.perWeek;
          const look = STOCK_LOOK[stockState(weeksLeft, lead)];
          return (
            <li key={item.name} className="flex items-center justify-between gap-4 py-3">
              <div className="flex min-w-0 flex-col">
                <span className="text-[14px] font-semibold">{item.name}</span>
                <span className="text-[12.5px] text-fg-3 tabular-nums">
                  {item.onHand} in stock, about {weeksLeft.toFixed(0)} weeks left
                </span>
              </div>
              <span
                className={cn(
                  "shrink-0 rounded-full px-2.5 py-1 text-[12.5px] font-semibold",
                  look.tone,
                )}
              >
                {look.text}
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

const KINDS = [
  { id: "dashboard", text: "Dashboard", Panel: DashboardPanel },
  { id: "spreadsheet", text: "Spreadsheet", Panel: SpreadsheetPanel },
  { id: "tool", text: "Custom tool", Panel: ToolPanel },
] as const;

type Kind = (typeof KINDS)[number]["id"];

export function Build(): ReactNode {
  const [kind, setKind] = useState<Kind>("dashboard");
  const titleId = useId();
  return (
    <Scene id="build" titleId={titleId}>
      <div className="grid items-start gap-10 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-16">
        <div className="lg:sticky lg:top-28">
          <Signed id="build" />
          <h2 id={titleId} className={cn(H2, "mt-6")}>
            Describe it and Dipper builds it
          </h2>
          <Ledes
            className="mt-5"
            text="Ask for a dashboard and Dipper drafts it, so you can check it before you publish. It builds spreadsheets with live sales numbers too, and custom tools like a reorder planner when a dashboard won’t do."
          />
        </div>
        <div className="min-w-0">
          <div className={cn(CARD, "overflow-hidden")}>
            {/* Every version sits in the same cell, so the card keeps the height of the tallest. */}
            <div className="grid p-6 *:col-start-1 *:row-start-1 sm:p-8">
              {KINDS.map(({ id, Panel }) => (
                <div
                  key={id}
                  inert={id !== kind}
                  className={cn(
                    id === kind ? "visible animate-row-in motion-reduce:animate-none" : "invisible",
                  )}
                >
                  <Panel />
                </div>
              ))}
            </div>
            <Suggestions label="Ask for a" options={KINDS} chosen={kind} onChoose={setKind} />
          </div>
        </div>
      </div>
    </Scene>
  );
}
