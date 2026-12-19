// Storybook only: can one compact chip take an editor from a value to its card mappings and back?
import type { Meta, StoryObj } from "@storybook/react-vite";
import {
  ArrowLeft,
  CaseSensitive,
  Check,
  ChevronDown,
  CircleHelp,
  Filter,
  Layers,
  LayoutGrid,
  LineChart,
  Lock,
  Search,
  Settings,
  X,
} from "lucide-react";
import { useState } from "react";
import { Button } from "../../vendor/shadcn/button.tsx";
import { PILL, PillName } from "../inputs/fields.tsx";

const keys = ["geography", "segments"] as const;
type Key = (typeof keys)[number];
const options = {
  geography: ["US", "CA", "GB", "DE", "FR", "AU", "NZ"],
  segments: ["Returning customers", "High value", "Full price"],
};
const operators = [
  "is",
  "is not",
  "starts with",
  "ends with",
  "includes",
  "does not include",
  "is empty",
  "is not empty",
];
const orderFields = ["Shipping country", "Billing country"];
const cards = [
  { title: "Net revenue", cube: "Shopify orders", fields: orderFields },
  { title: "Orders", cube: "Shopify orders", fields: orderFields },
  { title: "Ad spend", cube: "Paid media", fields: ["Target country", "Account country"] },
  { title: "Units in stock", cube: "Inventory", fields: [] },
  { title: "Average order value", cube: "Shopify orders", fields: orderFields },
  {
    title: "Revenue per ad dollar",
    cube: "Shopify orders + Paid media",
    fields: ["Shipping + target country", "Shipping country only", "Target country only"],
  },
];
interface Rule {
  label: string;
  values: string[];
  defaults: string[];
  operator: string;
  defaultOperator: string;
  multiple: boolean;
  required: boolean;
  locked: boolean;
  targets: string[];
}
const base = {
  multiple: true,
  required: false,
  locked: false,
  operator: "is",
  defaultOperator: "is",
};
const initial: Record<Key, Rule> = {
  geography: {
    ...base,
    label: "Geography",
    values: ["US"],
    defaults: ["US"],
    targets: [
      "Shipping country",
      "Shipping country",
      "Target country",
      "",
      "",
      "Shipping + target country",
    ],
  },
  segments: {
    ...base,
    label: "Order segments",
    operator: "match all",
    defaultOperator: "match all",
    values: [],
    defaults: [],
    targets: ["Order segments", "Order segments", "", "", "", "Order segments"],
  },
};
const mapped = (rule: Rule) => rule.targets.filter(Boolean).length;
const needsValue = (operator: string) => !operator.endsWith("empty");
function summary(rule: Rule) {
  if (!needsValue(rule.operator)) {
    return rule.operator;
  }
  if (!rule.values.length) {
    return "All";
  }
  const prefix = ["is", "match all"].includes(rule.operator) ? "" : `${rule.operator} `;
  return prefix + rule.values.join(rule.operator === "match all" ? " + " : ", ");
}
function fields(key: Key, i: number) {
  const card = cards[i];
  if (key === "geography") {
    return card?.fields ?? [];
  }
  return card?.cube.startsWith("Shopify") === true ? ["Order segments"] : [];
}
function partial(i: number, field: string) {
  if (i !== 5 || !field || field === "Shipping + target country") {
    return null;
  }
  return field === "Target country only"
    ? "Only ad spend changes. Revenue stays fixed."
    : "Only revenue changes. Ad spend stays fixed.";
}
function countryShare(rule: Rule, field: string) {
  if (!field || (needsValue(rule.operator) && !rule.values.length)) {
    return 1;
  }
  if (rule.operator === "is empty") {
    return 0;
  }
  if (rule.operator === "is not empty") {
    return 1;
  }
  const shares = field.startsWith("Billing")
    ? [55, 21, 10, 5, 4, 3, 2]
    : field.startsWith("Account")
      ? [70, 10, 8, 4, 3, 3, 2]
      : [60, 15, 10, 5, 4, 4, 2];
  return (
    options.geography.reduce((sum, code, i) => {
      const hit = rule.values.some((v) => {
        if (rule.operator === "starts with") {
          return code.startsWith(v);
        }
        if (rule.operator === "ends with") {
          return code.endsWith(v);
        }
        if (rule.operator.includes("include")) {
          return code.includes(v);
        }
        return code === v;
      });
      return hit !== rule.operator.includes("not") ? sum + (shares[i] ?? 0) : sum;
    }, 0) / 100
  );
}
function metric(i: number, { geography, segments }: Record<Key, Rule>) {
  const field = geography.targets[i] ?? "";
  const region = countryShare(geography, field);
  const selected = segments.targets[i] !== "" ? segments.values : [];
  const share = selected.reduce(
    (n, s) => n * ([0.6, 0.25, 0.8][options.segments.indexOf(s)] ?? 1),
    1,
  );
  const orders = Math.round(12000 * share * (field === "Target country only" ? 1 : region));
  const price = selected.includes("High value") ? 96 : 48;
  const spend = 120000 * (field === "Shipping country only" ? 1 : region);
  if ((i === 5 && !spend) || (i === 4 && !orders)) {
    return "—";
  }
  const n = [orders * price, orders, spend, 18420, price, (orders * price) / spend][i] ?? 0;
  return (
    (i === 1 || i === 3 ? "" : "$") +
    n.toLocaleString("en-US", {
      minimumFractionDigits: i >= 4 ? 2 : 0,
      maximumFractionDigits: i >= 4 ? 2 : 0,
    })
  );
}

const quiet = "text-xs text-fg-3";
const action = "rounded-control px-2 py-1.5 text-sm font-medium hover:bg-hover disabled:opacity-40";
const icon = "rounded-control p-1.5 text-fg-3 hover:bg-hover hover:text-foreground";
const box = "rounded-control border bg-card px-2.5 py-2 text-sm";
const panel = "rounded-control border bg-popover p-4 text-sm shadow-pop";

type Change = (change: Partial<Rule>) => void;
function Multiple({ rule, patch }: { rule: Rule; patch: Change }) {
  return (
    <label className="flex items-start gap-2 py-2">
      <input
        className="mt-1"
        type="checkbox"
        checked={rule.multiple}
        onChange={(e) => {
          const multiple = e.target.checked;
          patch({
            multiple,
            values: multiple ? rule.values : rule.values.slice(0, 1),
            defaults: multiple ? rule.defaults : rule.defaults.slice(0, 1),
          });
        }}
      />
      <span>
        Allow multiple values
        <span className={`block ${quiet}`}>Viewers can pick more than one value.</span>
      </span>
    </label>
  );
}
function Preferences({ rule, patch }: { rule: Rule; patch: Change }) {
  return (
    <div className="space-y-3">
      <label className="block">
        Filter name
        <input
          className={`${box} mt-1 w-full`}
          value={rule.label}
          onChange={(e) => {
            patch({ label: e.target.value });
          }}
        />
      </label>
      <div className="rounded-control bg-hover p-3">
        <p className={quiet}>Default for everyone</p>
        <p className="my-1 font-medium">
          {summary({ ...rule, operator: rule.defaultOperator, values: rule.defaults })}
        </p>
        <button
          className="text-xs font-medium underline underline-offset-4"
          onClick={() => {
            patch({ defaults: rule.values, defaultOperator: rule.operator });
          }}
        >
          Use current selection
        </button>
      </div>
      <Multiple rule={rule} patch={patch} />
      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          checked={rule.required}
          onChange={(e) => {
            patch({ required: e.target.checked });
          }}
        />
        Require a selection
      </label>
      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          checked={rule.locked}
          onChange={(e) => {
            patch({ locked: e.target.checked });
          }}
        />
        Lock filter for viewers
      </label>
    </div>
  );
}
function Picker({
  rule,
  patch,
  kind,
  disabled,
}: {
  rule: Rule;
  patch: Change;
  kind: Key;
  disabled: boolean;
}) {
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState(false);
  const pattern = !["is", "is not", "match all"].includes(rule.operator);
  const matches = options[kind].filter((v) => v.toLowerCase().includes(search.toLowerCase()));
  function toggle(v: string) {
    patch({
      values: rule.values.includes(v)
        ? rule.values.filter((s) => s !== v)
        : rule.multiple
          ? [...rule.values, v]
          : [v],
    });
    setSearch("");
    setOpen(false);
  }
  return (
    <div
      className="relative"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) {
          setOpen(false);
        }
      }}
    >
      <div
        className={`${box} flex flex-wrap items-center gap-1 focus-within:ring-1 focus-within:ring-ring`}
      >
        {rule.values.map((v) => (
          <button
            key={v}
            disabled={disabled}
            className="flex items-center gap-1 rounded-full bg-hover px-2 py-1 text-xs"
            aria-label={`Remove ${v}`}
            onClick={() => {
              toggle(v);
            }}
          >
            {v}
            {disabled ? null : <X size={13} />}
          </button>
        ))}
        {rule.values.length === 0 ? <Search size={14} className="text-fg-3" /> : null}
        <input
          aria-label={`Search ${rule.label}`}
          disabled={disabled}
          className="min-w-20 flex-1 bg-transparent p-1 outline-none"
          placeholder={rule.values.length === 0 ? "Search values…" : ""}
          value={search}
          onFocus={() => {
            setOpen(true);
          }}
          onClick={() => {
            setOpen(true);
          }}
          onChange={(e) => {
            setSearch(e.target.value);
            setOpen(true);
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape" && open) {
              e.stopPropagation();
              setOpen(false);
            }
            if (e.key === "Enter") {
              const v = pattern ? search.trim().toUpperCase() : matches[0];
              if (v !== undefined && v !== "") {
                toggle(v);
              }
            }
          }}
        />
      </div>
      {open ? (
        <div className="absolute z-20 mt-1 max-h-52 w-full overflow-auto rounded-control border bg-popover p-1 shadow-pop">
          {pattern && search.trim() ? (
            <button
              className={action}
              onClick={() => {
                toggle(search.trim().toUpperCase());
              }}
            >
              Use “{search.trim()}”
            </button>
          ) : null}
          {matches.map((v) => (
            <button
              key={v}
              className={`${action} flex w-full items-center gap-2 text-left`}
              onClick={() => {
                toggle(v);
              }}
            >
              <Check size={15} className={rule.values.includes(v) ? "" : "invisible"} />
              {v}
            </button>
          ))}
          {!matches.length && !pattern ? <p className="p-2 text-fg-3">No matching values</p> : null}
        </div>
      ) : null}
    </div>
  );
}

function Mapping({
  index,
  kind,
  rule,
  update,
  editor,
}: {
  index: number;
  kind: Key;
  rule: Rule;
  update: (value: string) => void;
  editor: boolean;
}) {
  const available = fields(kind, index);
  const value = rule.targets[index] ?? "";
  const card = cards[index];
  const warning = partial(index, value);
  if (!available.length) {
    return (
      <div className={`${panel} text-fg-3`}>
        {kind === "segments"
          ? `${card?.cube ?? "This card"} has no order segments.`
          : "No geography field in Inventory."}
      </div>
    );
  }
  if (!value) {
    return (
      <div className={`${panel} flex flex-wrap items-center justify-between gap-2`}>
        <span className="text-fg-3">Not filtered</span>
        {editor ? (
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              update(available[0] ?? "");
            }}
          >
            Filter this card
          </Button>
        ) : null}
      </div>
    );
  }
  const source = warning
    ? value.startsWith("Target")
      ? "Paid media"
      : "Shopify orders"
    : card?.cube;
  return (
    <div className={`${panel} space-y-2`}>
      <div className="flex items-center justify-between">
        <span className={quiet}>Filtered by</span>
        {editor ? (
          <button
            aria-label={`Disconnect ${card?.title ?? "card"}`}
            className="text-fg-3"
            onClick={() => {
              update("");
            }}
          >
            <X size={15} />
          </button>
        ) : null}
      </div>
      <div className="relative rounded-control border bg-card px-2 py-1.5">
        <span className="block pr-4 font-medium">{value}</span>
        <span className={quiet}>{source}</span>
        {editor && available.length > 1 ? (
          <>
            <ChevronDown size={15} className="absolute top-3 right-2" />
            <select
              aria-label={`Field for ${card?.title ?? "card"}`}
              className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
              value={value}
              onChange={(e) => {
                update(e.target.value);
              }}
            >
              {available.map((f) => (
                <option key={f}>{f}</option>
              ))}
            </select>
          </>
        ) : null}
      </div>
      {warning ? <p className="text-xs text-warning">{warning}</p> : null}
    </div>
  );
}

function Chart({ index }: { index: number }) {
  const paths = [0, 1].map((series) =>
    Array.from(
      { length: 31 },
      (_, n) =>
        `${String(n * 16)},${String(72 + series * 21 + 10 * Math.sin(n * 1.61 + index + series) + 9 * Math.cos(n * 0.65 + series) - n * 1.25)}`,
    ).join(" "),
  );
  return (
    <div className="mt-4">
      <svg viewBox="0 0 480 110" preserveAspectRatio="none" width="100%" height="115" aria-hidden>
        <path
          d="M0 15H480 M0 55H480 M0 95H480"
          stroke="var(--theme-chart-grid)"
          strokeDasharray="4 4"
        />
        {paths.map((p, i) => (
          <polyline
            key={p}
            points={p}
            fill="none"
            stroke="var(--theme-accent-ocean)"
            strokeOpacity={i === 0 ? 1 : 0.38}
            strokeDasharray={i === 0 ? undefined : "5 4"}
            strokeWidth="2"
            strokeLinejoin="round"
          />
        ))}
      </svg>
      <div className={`flex justify-between ${quiet}`}>
        <span>Nov 19</span>
        <span>Nov 29</span>
        <span>Dec 9</span>
        <span>Dec 18</span>
      </div>
    </div>
  );
}

function CardTargeting({
  viewer = false,
  startMapping = false,
}: {
  viewer?: boolean;
  startMapping?: boolean;
}) {
  const [editor, setEditor] = useState(!viewer);
  const [rules, setRules] = useState(initial);
  const [kind, choose] = useState<Key>(startMapping ? "segments" : "geography");
  const [draft, setDraft] = useState(initial[kind]);
  const [screen, show] = useState<"closed" | "filter" | "gear" | "cards">(
    startMapping ? "cards" : viewer ? "closed" : "filter",
  );
  const [operator, menu] = useState(false);
  const [before, setBefore] = useState(draft.targets);
  const [inspect, inspectCard] = useState<number>();
  const mapping = screen === "cards";
  const locked = !editor && draft.locked;
  const patch: Change = (change) => {
    setDraft({ ...draft, ...change });
  };
  const invalid =
    !draft.label.trim() || (draft.required && needsValue(draft.operator) && !draft.values.length);
  function close() {
    show("closed");
    menu(false);
    inspectCard(undefined);
  }
  function open(key: Key) {
    close();
    choose(key);
    setDraft(rules[key]);
    show("filter");
  }
  function back() {
    patch({ targets: before });
    show("filter");
  }
  function bulk(all: boolean) {
    patch({
      targets: cards.map((_, i) => {
        const current = draft.targets[i] ?? "";
        return all ? current || (fields(kind, i)[0] ?? "") : "";
      }),
    });
  }
  return (
    <main
      className="target-demo min-h-screen bg-background px-4 py-6 text-foreground sm:px-8"
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          if (operator) {
            menu(false);
          } else if (mapping) {
            back();
          } else {
            close();
          }
        }
      }}
    >
      <style>{`
   .target-demo {font-size:14px; padding-bottom:180px}
   .target-demo input[type=checkbox]{accent-color:var(--theme-primary);width:15px;height:15px}
   .target-demo .board{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:16px}
   .target-demo article{min-height:202px;position:relative}
   .target-demo article:nth-child(n+5){grid-column:span 2;min-height:305px}
   .target-demo .targets article{min-height:231px;outline:1px solid var(--theme-border-strong)}
   .target-demo .targets article:nth-child(-n+4) .opacity-30{visibility:hidden}
   .target-demo .targets article:nth-child(n+5){min-height:305px}
   .target-demo .targets article[data-state=off]{outline-style:dashed}
   .target-demo .targets article[data-state=on]{outline:2px solid var(--theme-accent-ocean)}
   .target-demo .targets article[data-state=partial]{outline:2px solid var(--theme-warning)}
   .target-demo .targets article[data-state=unavailable]{background:var(--theme-sunken)}
   .target-demo .map{position:absolute;top:55%;left:50%;transform:translate(-50%,-50%);width:min(340px,calc(100% - 28px))}
   .target-demo .map:focus-within{outline:2px solid var(--theme-accent-ocean);border-radius:var(--theme-radius-control)}
   .target-demo .popover{position:absolute;top:calc(100% + 8px);width:min(420px,100%);left:0;z-index:20}
   .target-demo .tools{position:sticky;top:0;z-index:30;background:var(--theme-page);padding:12px 0}
   @media(min-width:740px){.target-demo .popover[data-key=segments]{left:166px}}
   @media(max-width:1060px){.target-demo .board{grid-template-columns:repeat(2,minmax(0,1fr))}}
   @media(max-width:580px){.target-demo .board{display:block}.target-demo article{margin-bottom:14px}.target-demo .tools{font-size:12px}.target-demo .popover{position:relative;top:0}.target-demo .tools:has(.popover){position:relative}}
  `}</style>
      <div className="mx-auto max-w-7xl">
        <header className="mb-2 flex items-center gap-3">
          <div className="rounded-control bg-selected p-2">
            <LineChart size={20} />
          </div>
          <div>
            <h1 className="text-xl font-semibold tracking-tight">Sales overview</h1>
            <p className={quiet}>Acme · Last 30 days</p>
          </div>
          <Button
            className="ml-auto"
            size="sm"
            variant="outline"
            onClick={() => {
              close();
              setEditor(!editor);
            }}
          >
            {editor ? "Preview as viewer" : "Edit dashboard"}
          </Button>
        </header>
        <div className="tools">
          {mapping ? (
            <div className="flex flex-wrap items-center gap-2 rounded-control border bg-card p-2 shadow-card">
              <button
                className={`${action} flex items-center gap-2`}
                onClick={() => {
                  show("filter");
                }}
              >
                <ArrowLeft size={16} />
                {draft.label}
              </button>
              <span className="text-fg-3" role="status">
                {mapped(draft)} of {cards.length} cards
              </span>
              {editor ? (
                <>
                  <button
                    className={action}
                    onClick={() => {
                      bulk(true);
                    }}
                  >
                    All compatible
                  </button>
                  <button
                    className={action}
                    onClick={() => {
                      bulk(false);
                    }}
                  >
                    None
                  </button>
                  <Button className="ml-auto" size="sm" variant="ghost" onClick={back}>
                    Cancel
                  </Button>
                </>
              ) : null}
              <Button
                className={editor ? "" : "ml-auto"}
                size="sm"
                onClick={() => {
                  show("filter");
                }}
              >
                Done
              </Button>
            </div>
          ) : (
            <div className="relative flex flex-wrap gap-2">
              {keys.map((key) => (
                <button
                  key={key}
                  className={PILL}
                  aria-expanded={screen !== "closed" && key === kind}
                  onClick={() => {
                    if (key === kind && screen !== "closed") {
                      close();
                    } else {
                      open(key);
                    }
                  }}
                >
                  <PillName>{rules[key].label}</PillName>
                  {summary(rules[key])}
                  {rules[key].locked ? <Lock size={13} /> : <ChevronDown size={13} />}
                </button>
              ))}
              {screen !== "closed" ? (
                <section className={`popover ${panel} space-y-4`} data-key={kind}>
                  <div className="flex flex-wrap items-center gap-2">
                    {kind === "geography" ? <CaseSensitive size={20} /> : <Layers size={18} />}
                    <strong className="font-semibold">{draft.label || "Filter name"}</strong>
                    <span
                      title={
                        kind === "geography"
                          ? "Country field chosen for each card"
                          : "All selected segments must match"
                      }
                    >
                      <CircleHelp size={15} className="text-fg-3" />
                    </span>
                    {screen === "filter" && kind === "geography" ? (
                      <button
                        className={`${action} flex items-center gap-1`}
                        disabled={locked}
                        aria-expanded={operator}
                        onClick={() => {
                          menu(!operator);
                        }}
                      >
                        {draft.operator}
                        <ChevronDown size={14} />
                      </button>
                    ) : null}
                    {editor ? (
                      <button
                        aria-label="Filter settings"
                        className={`${icon} ml-auto`}
                        onClick={() => {
                          menu(false);
                          show(screen === "gear" ? "filter" : "gear");
                        }}
                      >
                        {screen === "gear" ? <ArrowLeft size={17} /> : <Settings size={17} />}
                      </button>
                    ) : null}
                  </div>
                  {operator ? (
                    <div className="absolute top-10 right-4 z-30 w-64 rounded-control border bg-popover p-2 shadow-pop">
                      {operators.map((op) => (
                        <button
                          key={op}
                          className={`${action} flex w-full items-center justify-between`}
                          onClick={() => {
                            patch({ operator: op });
                            menu(false);
                          }}
                        >
                          {op}
                          {draft.operator === op ? <Check size={15} /> : null}
                        </button>
                      ))}
                      {editor ? (
                        <div className="border-t px-2">
                          <Multiple rule={draft} patch={patch} />
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                  {screen === "gear" ? (
                    <Preferences rule={draft} patch={patch} />
                  ) : (
                    <>
                      {kind === "segments" ? (
                        <p className={quiet}>Orders must match every selected segment.</p>
                      ) : null}
                      {needsValue(draft.operator) ? (
                        <Picker
                          key={kind}
                          kind={kind}
                          rule={draft}
                          patch={patch}
                          disabled={locked}
                        />
                      ) : null}
                      {locked ? (
                        <p className={quiet}>This filter is locked by the editor.</p>
                      ) : null}
                      <div className="flex flex-wrap items-center gap-1.5">
                        <LayoutGrid size={15} />
                        <span className={mapped(draft) ? "text-fg-3" : "text-warning"}>
                          Applies to {mapped(draft)} of {cards.length} cards
                        </span>
                        <span>·</span>
                        <button
                          className="font-medium hover:underline"
                          onClick={() => {
                            menu(false);
                            setBefore(draft.targets);
                            show("cards");
                          }}
                        >
                          {editor ? "Choose cards" : "View cards"}
                        </button>
                      </div>
                    </>
                  )}
                  {invalid ? (
                    <p className="text-xs text-warning">
                      {draft.label.trim()
                        ? "Choose a value for this required filter."
                        : "Give the filter a name."}
                    </p>
                  ) : null}
                  <footer className="flex flex-wrap items-center gap-2 border-t pt-3">
                    {!locked && screen !== "gear" ? (
                      <button
                        className={action}
                        onClick={() => {
                          patch({ values: draft.defaults, operator: draft.defaultOperator });
                        }}
                      >
                        Reset to default
                      </button>
                    ) : null}
                    <Button variant="outline" className="ml-auto" size="sm" onClick={close}>
                      {locked ? "Close" : "Cancel"}
                    </Button>
                    {locked ? null : (
                      <Button
                        size="sm"
                        disabled={invalid}
                        onClick={() => {
                          setRules({ ...rules, [kind]: draft });
                          close();
                        }}
                      >
                        Apply
                      </Button>
                    )}
                  </footer>
                </section>
              ) : null}
            </div>
          )}
        </div>
        <div className={`board mt-2 ${mapping ? "targets" : ""}`}>
          {cards.map((card, i) => {
            const value = draft.targets[i] ?? "";
            const connected = keys.filter((key) => Boolean(rules[key].targets[i]));
            const state = !fields(kind, i).length
              ? "unavailable"
              : !value
                ? "off"
                : partial(i, value)
                  ? "partial"
                  : "on";
            return (
              <article
                key={card.title}
                className="rounded-card bg-card p-4 shadow-card"
                data-state={state}
              >
                <div className="flex items-center justify-between gap-1">
                  <h2 className="font-medium">{card.title}</h2>
                  {mapping ? null : (
                    <button
                      aria-label={`Filters for ${card.title}`}
                      className={icon}
                      onClick={() => {
                        close();
                        inspectCard(inspect === i ? undefined : i);
                      }}
                    >
                      <Filter size={14} />
                    </button>
                  )}
                </div>
                <div className={mapping ? "opacity-30" : ""}>
                  <p className="mt-6 text-3xl font-semibold tracking-tight tabular-nums">
                    {metric(i, rules)}
                  </p>
                  {i >= 4 ? (
                    <Chart index={i} />
                  ) : (
                    <p className="mt-3 text-xs text-fg-3">
                      {["+12.4%", "+8.7%", "+5.1%", "−2.6%"][i]} vs. previous 30 days
                    </p>
                  )}
                </div>
                {mapping ? (
                  <div className="map">
                    <Mapping
                      kind={kind}
                      index={i}
                      rule={draft}
                      editor={editor}
                      update={(next) => {
                        patch({ targets: draft.targets.map((f, j) => (j === i ? next : f)) });
                      }}
                    />
                  </div>
                ) : null}
                {inspect === i && !mapping ? (
                  <div className={`map ${panel} z-10 space-y-2`}>
                    <p className="font-medium">Connected filters</p>
                    {!connected.length ? <p className={quiet}>No filters apply.</p> : null}
                    {connected.map((key) => {
                      const rule = rules[key];
                      const field = rule.targets[i] ?? "";
                      return (
                        <div key={key}>
                          <p>
                            {rule.label}: {summary(rule)}
                          </p>
                          <p className={quiet}>{partial(i, field) ?? field}</p>
                        </div>
                      );
                    })}
                    <button
                      className={action}
                      onClick={() => {
                        inspectCard(undefined);
                      }}
                    >
                      Close
                    </button>
                  </div>
                ) : null}
              </article>
            );
          })}
        </div>
      </div>
    </main>
  );
}
const meta = {
  title: "Prototypes/Card targeting",
  component: CardTargeting,
  parameters: { layout: "fullscreen" },
} satisfies Meta<typeof CardTargeting>;
export default meta;
type Story = StoryObj<typeof meta>;
export const Editor: Story = {};
export const ChooseCards: Story = { args: { startMapping: true } };
export const Viewer: Story = { args: { viewer: true } };
