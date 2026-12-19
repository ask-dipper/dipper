// PROTOTYPE: The Retention CRM custom app rendered inside Dipper's isolated app viewport.
// Demonstrates governed reads, shared operational tables, per-user preferences, on-demand Python
// analysis, visual AND/OR segment builder, v2 Wholesale Kanban, and host-confirmed Dipper actions.
import {
  ArrowRightIcon,
  BookmarkIcon,
  CheckIcon,
  ChevronDownIcon,
  ClockIcon,
  CpuIcon,
  FileBarChart2Icon,
  FilterIcon,
  KanbanIcon,
  LockIcon,
  MailIcon,
  MessageSquarePlusIcon,
  PlusIcon,
  RefreshCwIcon,
  ShieldAlertIcon,
  ShoppingBagIcon,
  SparklesIcon,
  Trash2Icon,
  UserCheckIcon,
  UsersIcon,
  XIcon,
} from "lucide-react";
import { useId, useMemo, useState, type ReactNode } from "react";
import { Button } from "../../vendor/shadcn/button.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../../vendor/shadcn/dropdown-menu.tsx";
import { Input } from "../../vendor/shadcn/input.tsx";
import { cn } from "../../vendor/shadcn/utils.ts";
import { MENU, MENU_ITEM } from "../components/more-menu.tsx";
import { SearchBox } from "../components/search-box.tsx";
import { Segmented } from "../components/segmented.tsx";
import { StatusChip } from "../components/status-chip.tsx";
import { Tag } from "../components/tag.tsx";
import {
  CUSTOMERS,
  OWNERS,
  STAGES,
  evaluateSegment,
  formatGBP,
  maskEmail,
  type Customer,
  type CustomerAssignment,
  type CustomerNote,
  type HostActionRequest,
  type Persona,
  type RuleField,
  type RuleOperator,
  type SavedSegment,
  type SegmentCondition,
  type SegmentGroup,
  type StageId,
} from "./custom-apps-data.ts";

export type CrmTab = "directory" | "segments" | "wholesale";

export interface PersonalViewPref {
  readonly query: string;
  readonly channel: "All" | "Wholesale" | "DTC";
  readonly onlyAtRisk: boolean;
}

export interface RetentionCrmProps {
  readonly persona: Persona;
  readonly hasPersistence: boolean;
  readonly hasWholesaleKanban: boolean;
  readonly isDraftPreview?: boolean;
  readonly initialTab?: CrmTab;
  readonly notes: readonly CustomerNote[];
  readonly assignments: Readonly<Record<string, CustomerAssignment>>;
  readonly segments: readonly SavedSegment[];
  readonly personalView: PersonalViewPref | undefined;
  readonly onSavePersonalView: (pref: PersonalViewPref | undefined) => void;
  readonly onAddNote: (customerId: string, body: string) => void;
  readonly onUpdateAssignment: (
    customerId: string,
    patch: { readonly assignedTo?: string; readonly stage?: StageId },
  ) => void;
  readonly onSaveSegment: (segment: SavedSegment) => void;
  readonly onRequestAction: (request: HostActionRequest) => void;
  readonly onSdkEvent?: (summary: string) => void;
  readonly compact?: boolean;
}

const FIELD_META: Readonly<
  Record<
    RuleField,
    {
      readonly label: string;
      readonly kind: "number" | "boolean" | "enum";
      readonly options?: readonly string[];
      readonly defaultValue: string;
    }
  >
> = {
  lifetimeRevenue: { label: "Lifetime revenue (£)", kind: "number", defaultValue: "500" },
  daysSinceLastOrder: { label: "Days since last order", kind: "number", defaultValue: "90" },
  orderCount: { label: "Order count", kind: "number", defaultValue: "3" },
  emailSubscribed: {
    label: "Email subscribed",
    kind: "boolean",
    options: ["true", "false"],
    defaultValue: "true",
  },
  channel: {
    label: "Channel",
    kind: "enum",
    options: ["Wholesale", "DTC"],
    defaultValue: "Wholesale",
  },
  region: {
    label: "Region",
    kind: "enum",
    options: ["UK", "US", "EU"],
    defaultValue: "UK",
  },
  stage: {
    label: "Follow-up stage",
    kind: "enum",
    options: ["triage", "outreach", "awaiting_samples", "follow_up", "retained"],
    defaultValue: "outreach",
  },
};

const OPERATOR_LABELS: Readonly<Record<RuleOperator, string>> = {
  gt: "is over",
  lt: "is under",
  eq: "is",
};

const RULE_FIELDS: readonly RuleField[] = [
  "lifetimeRevenue",
  "daysSinceLastOrder",
  "orderCount",
  "emailSubscribed",
  "channel",
  "region",
  "stage",
];

function stageInfo(stageId: StageId, hasWholesaleKanban: boolean) {
  const found = STAGES.find((s) => s.id === stageId);
  if (found !== undefined) {
    if (found.addedInV2 === true && !hasWholesaleKanban) {
      return {
        ...found,
        label: `${found.label} (v2 record)`,
      };
    }
    return found;
  }
  return { id: "triage" as const, label: "Needs review", tone: "bg-neutral-bg text-neutral" };
}

function churnTone(score: number): string {
  if (score >= 0.7) {
    return "bg-bad-bg text-bad";
  }
  if (score >= 0.45) {
    return "bg-warning-bg text-warning";
  }
  return "bg-good-bg text-good";
}

function SelectPill<T extends string>({
  label,
  value,
  options,
  onChange,
  disabled,
}: {
  readonly label?: string;
  readonly value: T;
  readonly options: readonly { readonly value: T; readonly label: string }[];
  readonly onChange: (value: T) => void;
  readonly disabled?: boolean;
}): ReactNode {
  const current = options.find((opt) => opt.value === value)?.label ?? value;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild disabled={disabled}>
        <button
          type="button"
          className={cn(
            "inline-flex h-8 items-center gap-1.5 rounded-control border border-border bg-card px-2.5 text-[12.5px] font-medium text-foreground transition-colors hover:bg-hover disabled:cursor-not-allowed disabled:opacity-55",
          )}
        >
          {label === undefined ? null : <span className="font-normal text-fg-3">{label}</span>}
          <span className="truncate">{current}</span>
          <ChevronDownIcon aria-hidden="true" className="size-3.5 shrink-0 text-fg-3" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className={cn(MENU, "min-w-40")}>
        {options.map((opt) => (
          <DropdownMenuItem
            key={opt.value}
            className={cn(MENU_ITEM, "justify-between")}
            onSelect={() => {
              onChange(opt.value);
            }}
          >
            <span>{opt.label}</span>
            {opt.value === value ? <CheckIcon className="size-3.5 text-brand-strong" /> : null}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function RetentionCrm({
  persona,
  hasPersistence,
  hasWholesaleKanban,
  isDraftPreview = false,
  initialTab = "directory",
  notes,
  assignments,
  segments,
  personalView,
  onSavePersonalView,
  onAddNote,
  onUpdateAssignment,
  onSaveSegment,
  onRequestAction,
  onSdkEvent,
  compact = false,
}: RetentionCrmProps): ReactNode {
  const segmentNameId = useId();
  const [activeTab, setActiveTab] = useState<CrmTab>(
    initialTab === "wholesale" && !hasWholesaleKanban ? "directory" : initialTab,
  );
  const effectiveTab: CrmTab =
    activeTab === "wholesale" && !hasWholesaleKanban ? "directory" : activeTab;

  // Directory filters (personal preferences separate from shared records)
  const [query, setQuery] = useState(personalView?.query ?? "");
  const [channelFilter, setChannelFilter] = useState<"All" | "Wholesale" | "DTC">(
    personalView?.channel ?? "All",
  );
  const [onlyAtRisk, setOnlyAtRisk] = useState(personalView?.onlyAtRisk ?? false);
  const [selectedCustomerId, setSelectedCustomerId] = useState<string | null>(
    compact ? null : "cust_101",
  );
  const [noteDraft, setNoteDraft] = useState("");
  const [pythonScores, setPythonScores] = useState<Record<string, { score: number; ms: number }>>(
    {},
  );
  const [pythonBusyId, setPythonBusyId] = useState<string | null>(null);

  // Segment builder state
  const [selectedSegmentId, setSelectedSegmentId] = useState<string>(
    segments[0]?.id ?? "seg_vip_risk",
  );
  const fallbackSegment: SavedSegment = {
    id: "seg_empty",
    name: "Untitled segment",
    description: "",
    ownerName: persona.name,
    ownerEmail: persona.email,
    updatedAt: "Just now",
    rootCombinator: "AND",
    groups: [],
  };
  const activeSavedSegment =
    segments.find((seg) => seg.id === selectedSegmentId) ?? segments[0] ?? fallbackSegment;
  const [segmentName, setSegmentName] = useState(activeSavedSegment.name);
  const [rootCombinator, setRootCombinator] = useState<"AND" | "OR">(
    activeSavedSegment.rootCombinator,
  );
  const [groups, setGroups] = useState<readonly SegmentGroup[]>(activeSavedSegment.groups);
  const [segmentSavedFeedback, setSegmentSavedFeedback] = useState<string | null>(null);

  // Permission-scoped governed reads
  const permittedCustomers = useMemo(
    () => CUSTOMERS.filter((c) => persona.allowedRegions.includes(c.region)),
    [persona.allowedRegions],
  );
  const hiddenCount = CUSTOMERS.length - permittedCustomers.length;

  const filteredDirectory = useMemo(() => {
    const q = query.trim().toLowerCase();
    return permittedCustomers.filter((customer) => {
      if (channelFilter !== "All" && customer.channel !== channelFilter) {
        return false;
      }
      if (onlyAtRisk && customer.churnScore < 0.65) {
        return false;
      }
      if (q === "") {
        return true;
      }
      const assignment = assignments[customer.id];
      return (
        customer.name.toLowerCase().includes(q) ||
        customer.company.toLowerCase().includes(q) ||
        customer.region.toLowerCase().includes(q) ||
        (assignment?.assignedTo.toLowerCase().includes(q) ?? false)
      );
    });
  }, [assignments, channelFilter, onlyAtRisk, permittedCustomers, query]);

  const selectedCustomer: Customer | undefined = useMemo(
    () =>
      permittedCustomers.find((c) => c.id === selectedCustomerId) ??
      (compact ? undefined : permittedCustomers[0]),
    [compact, permittedCustomers, selectedCustomerId],
  );

  // Live segment evaluation against permitted data ONLY
  const segmentMatches = useMemo(
    () => evaluateSegment(permittedCustomers, assignments, rootCombinator, groups),
    [assignments, groups, permittedCustomers, rootCombinator],
  );
  const segmentRevenue = useMemo(
    () => segmentMatches.reduce((sum, c) => sum + c.lifetimeRevenue, 0),
    [segmentMatches],
  );

  // All-company match count (only used to explain what the restricted viewer's policy filtered out, never leaking rows)
  const hiddenSegmentMatches = useMemo(() => {
    if (hiddenCount === 0) {
      return 0;
    }
    const allMatches = evaluateSegment(CUSTOMERS, assignments, rootCombinator, groups);
    return Math.max(0, allMatches.length - segmentMatches.length);
  }, [assignments, groups, hiddenCount, rootCombinator, segmentMatches.length]);

  const availableStages = useMemo(
    () => STAGES.filter((s) => s.addedInV2 !== true || hasWholesaleKanban),
    [hasWholesaleKanban],
  );

  const tabChoices = useMemo(() => {
    const base: { value: CrmTab; label: string }[] = [
      { value: "directory", label: `Directory (${String(permittedCustomers.length)})` },
      { value: "segments", label: `Segments (${String(segments.length)})` },
    ];
    if (hasWholesaleKanban) {
      base.push({ value: "wholesale", label: "Wholesale board" });
    }
    return base;
  }, [hasWholesaleKanban, permittedCustomers.length, segments.length]);

  const loadSegment = (seg: SavedSegment) => {
    setSelectedSegmentId(seg.id);
    setSegmentName(seg.name);
    setRootCombinator(seg.rootCombinator);
    setGroups(seg.groups);
    setSegmentSavedFeedback(null);
    onSdkEvent?.(`dipper.tables.find("segments", { id: "${seg.id}" })`);
  };

  const handleAddNote = () => {
    if (selectedCustomer === undefined || noteDraft.trim() === "") {
      return;
    }
    onAddNote(selectedCustomer.id, noteDraft.trim());
    setNoteDraft("");
    onSdkEvent?.(`dipper.tables.insert("customer_notes", { customer_id: "${selectedCustomer.id}" })`);
  };

  const handleRerunPython = (customer: Customer) => {
    setPythonBusyId(customer.id);
    onSdkEvent?.(`dipper.python.run("functions/churn_score.py", { customer_id: "${customer.id}" })`);
    window.setTimeout(() => {
      const delta = (customer.daysSinceLastOrder % 5) * 0.01 - 0.02;
      const next = Math.min(0.96, Math.max(0.05, Number((customer.churnScore + delta).toFixed(2))));
      setPythonScores((prev) => ({ ...prev, [customer.id]: { score: next, ms: 164 } }));
      setPythonBusyId(null);
    }, 320);
  };

  const updateCondition = (
    groupId: string,
    condId: string,
    patch: Partial<SegmentCondition>,
  ) => {
    setGroups((prev) =>
      prev.map((group) =>
        group.id !== groupId
          ? group
          : {
              ...group,
              conditions: group.conditions.map((cond) =>
                cond.id !== condId ? cond : { ...cond, ...patch },
              ),
            },
      ),
    );
    setSegmentSavedFeedback(null);
  };

  const removeCondition = (groupId: string, condId: string) => {
    setGroups((prev) =>
      prev
        .map((group) =>
          group.id !== groupId
            ? group
            : { ...group, conditions: group.conditions.filter((c) => c.id !== condId) },
        )
        .filter((group) => group.conditions.length > 0),
    );
    setSegmentSavedFeedback(null);
  };

  const addCondition = (groupId: string) => {
    setGroups((prev) =>
      prev.map((group) =>
        group.id !== groupId
          ? group
          : {
              ...group,
              conditions: [
                ...group.conditions,
                {
                  id: `cond_${String(Date.now())}`,
                  field: "daysSinceLastOrder",
                  operator: "gt",
                  value: "60",
                },
              ],
            },
      ),
    );
    setSegmentSavedFeedback(null);
  };

  const addGroup = () => {
    setGroups((prev) => [
      ...prev,
      {
        id: `grp_${String(Date.now())}`,
        combinator: "OR",
        conditions: [
          {
            id: `cond_${String(Date.now())}_1`,
            field: "channel",
            operator: "eq",
            value: "Wholesale",
          },
        ],
      },
    ]);
    setSegmentSavedFeedback(null);
  };

  const handleSaveCurrentSegment = () => {
    const trimmed = segmentName.trim() || "Untitled segment";
    const existing = segments.find((s) => s.name.toLowerCase() === trimmed.toLowerCase());
    const saved: SavedSegment = {
      id: existing?.id ?? `seg_${String(Date.now())}`,
      name: trimmed,
      description: `${String(groups.length)} rule group${groups.length === 1 ? "" : "s"} · live against permitted datasets`,
      ownerName: persona.name,
      ownerEmail: persona.email,
      updatedAt: "Just now",
      rootCombinator,
      groups,
    };
    onSaveSegment(saved);
    setSelectedSegmentId(saved.id);
    setSegmentSavedFeedback("Saved to segments table");
    onSdkEvent?.(`dipper.tables.upsert("segments", { name: "${trimmed}" })`);
  };

  const totalLtv = useMemo(
    () => filteredDirectory.reduce((sum, c) => sum + c.lifetimeRevenue, 0),
    [filteredDirectory],
  );
  const atRiskCount = useMemo(
    () => filteredDirectory.filter((c) => c.churnScore >= 0.65).length,
    [filteredDirectory],
  );

  const isPersonalViewSaved =
    personalView !== undefined &&
    personalView.query === query &&
    personalView.channel === channelFilter &&
    personalView.onlyAtRisk === onlyAtRisk;

  return (
    <div className="flex h-full min-h-0 flex-col bg-background text-foreground">
      {/* App-owned sub-header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-card px-5 py-3">
        <div className="flex flex-wrap items-center gap-3">
          <Segmented
            look="view"
            label="Retention CRM views"
            choices={tabChoices}
            value={effectiveTab}
            onChange={(next) => {
              setActiveTab(next);
              onSdkEvent?.(`dipper.navigate({ tab: "${next}" })`);
            }}
          />
          {hasWholesaleKanban && isDraftPreview ? (
            <StatusChip tone="bg-warning-bg text-warning">New in draft: Wholesale board</StatusChip>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-2 text-[12px] text-fg-3">
          {hasPersistence ? (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-sunken px-2.5 py-1 text-fg-2">
              <span className="size-1.5 rounded-full bg-good" />
              {isDraftPreview ? "Draft tables (isolated)" : "Shared app tables live"}
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-sunken px-2.5 py-1 text-fg-2">
              Read-only preview · no persistence yet
            </span>
          )}
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-8 gap-1.5 text-[12.5px] text-fg-2 hover:text-foreground"
            onClick={() => {
              onSdkEvent?.(`dipper.actions.request("app.create_report", { segment: "${segmentName}" })`);
              onRequestAction({
                command: "app.create_report",
                title: "Generate weekly retention report",
                summary:
                  "Create a governed Dipper report summarizing at-risk accounts, active outreach stages, and saved segment totals.",
                payload: {
                  app_id: "retention-crm",
                  segment_name: segmentName,
                  matching_accounts: segmentMatches.length,
                  historical_revenue_gbp: segmentRevenue,
                  destination_hub: "Retention & CRM",
                },
                consequence:
                  "Creates a new draft report in the Retention & CRM hub using governed Cube queries. No external messages or customer exports are sent.",
              });
            }}
          >
            <FileBarChart2Icon className="size-3.5" />
            Create weekly report
          </Button>
        </div>
      </div>

      {/* Viewer permission boundary banner when scoped */}
      {hiddenCount > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-info-bg px-5 py-2 text-[12.5px] text-info">
          <span className="flex items-center gap-2">
            <LockIcon className="size-3.5 shrink-0" />
            <span>
              <strong>Viewer scope active ({persona.scopeLabel}):</strong> showing{" "}
              {permittedCustomers.length} of {CUSTOMERS.length} governed customer records. EU &amp;
              US profiles are excluded by Dipper before reaching this app, and emails are masked.
            </span>
          </span>
        </div>
      ) : null}

      {/* Main app content */}
      {effectiveTab === "directory" ? (
        <div className="flex min-h-0 flex-1 overflow-hidden">
          {/* Left: Directory list & summary */}
          <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
            {/* Summary KPIs (flat hairline strip, no nested cards) */}
            <div className="grid grid-cols-3 divide-x divide-border border-b border-border bg-card">
              <div className="px-5 py-3">
                <p className="text-[12px] text-fg-3">Matching customers</p>
                <p className="mt-0.5 text-[20px] font-semibold tracking-tight tabular-nums">
                  {filteredDirectory.length}
                  <span className="ml-1.5 text-[12px] font-normal text-fg-3">
                    of {permittedCustomers.length}
                  </span>
                </p>
              </div>
              <div className="px-5 py-3">
                <p className="text-[12px] text-fg-3">Historical LTV</p>
                <p className="mt-0.5 text-[20px] font-semibold tracking-tight tabular-nums">
                  {formatGBP(totalLtv)}
                </p>
              </div>
              <div className="px-5 py-3">
                <p className="flex items-center gap-1.5 text-[12px] text-fg-3">
                  <span>High churn risk</span>
                  <span className="rounded-full bg-sunken px-1.5 py-0.5 text-[10px] font-medium text-fg-2">
                    Analysis
                  </span>
                </p>
                <p className="mt-0.5 text-[20px] font-semibold tracking-tight tabular-nums">
                  {atRiskCount}
                  <span className="ml-1.5 text-[12px] font-normal text-fg-3">
                    score ≥ 65%
                  </span>
                </p>
              </div>
            </div>

            {/* Filter toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line-faint bg-background px-5 py-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <SearchBox
                  label="Search customer, company, owner…"
                  words={query}
                  onWords={setQuery}
                  className="w-56"
                />
                <SelectPill
                  label="Channel"
                  value={channelFilter}
                  options={[
                    { value: "All", label: "All" },
                    { value: "Wholesale", label: "Wholesale" },
                    { value: "DTC", label: "DTC" },
                  ]}
                  onChange={setChannelFilter}
                />
                <button
                  type="button"
                  aria-pressed={onlyAtRisk}
                  onClick={() => {
                    setOnlyAtRisk((prev) => !prev);
                  }}
                  className={cn(
                    "inline-flex h-8 items-center gap-1.5 rounded-control border px-2.5 text-[12.5px] font-medium transition-colors",
                    onlyAtRisk
                      ? "border-border-strong bg-selected text-foreground"
                      : "border-border bg-card text-fg-2 hover:bg-hover hover:text-foreground",
                  )}
                >
                  <FilterIcon className="size-3.5" />
                  At risk only
                </button>
              </div>

              <button
                type="button"
                onClick={() => {
                  if (isPersonalViewSaved) {
                    onSavePersonalView(undefined);
                    onSdkEvent?.(`dipper.preferences.delete("directory_view")`);
                  } else {
                    onSavePersonalView({ query, channel: channelFilter, onlyAtRisk });
                    onSdkEvent?.(
                      `dipper.preferences.set("directory_view", { channel: "${channelFilter}", onlyAtRisk: ${String(onlyAtRisk)} })`,
                    );
                  }
                }}
                className={cn(
                  "inline-flex h-8 items-center gap-1.5 rounded-control px-2.5 text-[12.5px] font-medium transition-colors",
                  isPersonalViewSaved
                    ? "bg-selected text-foreground"
                    : "text-fg-2 hover:bg-hover hover:text-foreground",
                )}
                title="Saved only to your personal preferences (separate from shared team tables)"
              >
                <BookmarkIcon className="size-3.5" />
                {isPersonalViewSaved ? "Personal view saved" : "Save my view"}
              </button>
            </div>

            {/* Customer table */}
            <div className="min-h-0 flex-1 overflow-auto bg-card">
              <table className="w-full border-collapse text-left text-[13px]">
                <thead className="sticky top-0 z-10 border-b border-border bg-card text-[11.5px] font-medium text-fg-3">
                  <tr>
                    <th className="py-2.5 pl-5 pr-3 font-medium">Customer</th>
                    <th className="px-3 py-2.5 font-medium">Region</th>
                    <th className="px-3 py-2.5 text-right font-medium">Lifetime rev</th>
                    <th className="px-3 py-2.5 text-right font-medium">Quiet</th>
                    <th className="px-3 py-2.5 font-medium">Churn est.</th>
                    {hasPersistence ? (
                      <>
                        <th className="px-3 py-2.5 font-medium">Owner</th>
                        <th className="py-2.5 pl-3 pr-5 font-medium">Stage</th>
                      </>
                    ) : null}
                  </tr>
                </thead>
                <tbody className="divide-y divide-line-faint">
                  {filteredDirectory.map((customer) => {
                    const assignment = assignments[customer.id];
                    const stage = stageInfo(assignment?.stage ?? "triage", hasWholesaleKanban);
                    const score = pythonScores[customer.id]?.score ?? customer.churnScore;
                    const noteCount = notes.filter((n) => n.customerId === customer.id).length;
                    const isSelected = selectedCustomer?.id === customer.id;
                    return (
                      <tr
                        key={customer.id}
                        onClick={() => {
                          setSelectedCustomerId(customer.id);
                          onSdkEvent?.(`dipper.dataset("orders.history", { customer_id: "${customer.id}" })`);
                        }}
                        className={cn(
                          "cursor-pointer align-top transition-colors",
                          isSelected ? "bg-selected" : "hover:bg-hover",
                        )}
                      >
                        <td className="py-2.5 pl-5 pr-3">
                          <div className="font-medium text-foreground">{customer.name}</div>
                          <div className="mt-0.5 flex items-center gap-1.5 text-[12px] text-fg-3">
                            <span>{customer.company}</span>
                            <span>·</span>
                            <span>{customer.channel}</span>
                            {hasPersistence && noteCount > 0 ? (
                              <>
                                <span>·</span>
                                <span className="text-fg-2">{noteCount} note{noteCount === 1 ? "" : "s"}</span>
                              </>
                            ) : null}
                          </div>
                        </td>
                        <td className="px-3 py-2.5 text-fg-2">{customer.region}</td>
                        <td className="px-3 py-2.5 text-right font-medium tabular-nums">
                          {formatGBP(customer.lifetimeRevenue)}
                        </td>
                        <td className="px-3 py-2.5 text-right tabular-nums text-fg-2">
                          {customer.daysSinceLastOrder}d
                        </td>
                        <td className="px-3 py-2.5">
                          <StatusChip tone={churnTone(score)}>
                            <span className="tabular-nums">{Math.round(score * 100)}%</span>
                          </StatusChip>
                        </td>
                        {hasPersistence ? (
                          <>
                            <td className="px-3 py-2.5 text-fg-2">
                              {assignment?.assignedTo ?? "Unassigned"}
                            </td>
                            <td className="py-2.5 pl-3 pr-5">
                              <StatusChip tone={stage.tone}>{stage.label}</StatusChip>
                            </td>
                          </>
                        ) : null}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Right: Customer profile inspector */}
          {selectedCustomer !== undefined ? (
            <aside
              aria-label="Customer profile"
              className="flex w-96 shrink-0 flex-col border-l border-border bg-card"
            >
              <div className="flex items-start justify-between gap-3 border-b border-border px-5 py-4">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <h2 className="truncate text-[16px] font-semibold tracking-tight">
                      {selectedCustomer.name}
                    </h2>
                    <Tag>{selectedCustomer.channel}</Tag>
                  </div>
                  <p className="mt-0.5 truncate text-[12.5px] text-fg-2">
                    {selectedCustomer.company} · {selectedCustomer.region}
                  </p>
                  <p className="mt-1 flex items-center gap-1.5 text-[12px] text-fg-3">
                    <MailIcon className="size-3.5 shrink-0" />
                    <span className="truncate">
                      {persona.canSeeEmail
                        ? selectedCustomer.email
                        : `${maskEmail(selectedCustomer.email)} (masked)`}
                    </span>
                  </p>
                </div>
                {compact ? (
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    aria-label="Close profile"
                    onClick={() => {
                      setSelectedCustomerId(null);
                    }}
                  >
                    <XIcon className="size-4" />
                  </Button>
                ) : null}
              </div>

              <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-4">
                {/* Governed metrics strip */}
                <div className="grid grid-cols-3 gap-2 rounded-control bg-sunken p-3">
                  <div>
                    <div className="text-[11px] text-fg-3">LTV</div>
                    <div className="mt-0.5 text-[15px] font-semibold tabular-nums">
                      {formatGBP(selectedCustomer.lifetimeRevenue)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-fg-3">Orders</div>
                    <div className="mt-0.5 text-[15px] font-semibold tabular-nums">
                      {selectedCustomer.orderCount}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-fg-3">Last order</div>
                    <div className="mt-0.5 text-[15px] font-semibold tabular-nums">
                      {selectedCustomer.daysSinceLastOrder}d ago
                    </div>
                  </div>
                </div>

                {/* Python Churn Estimate (clearly labeled Analysis) */}
                <section className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <CpuIcon className="size-3.5 text-fg-3" />
                      <h3 className="text-[12.5px] font-semibold text-foreground">
                        Churn risk estimate
                      </h3>
                      <span className="rounded-full bg-sunken px-1.5 py-0.5 text-[10.5px] font-medium text-fg-2">
                        Analysis · Python
                      </span>
                    </div>
                    <button
                      type="button"
                      disabled={pythonBusyId === selectedCustomer.id}
                      onClick={() => {
                        handleRerunPython(selectedCustomer);
                      }}
                      className="inline-flex items-center gap-1 rounded-chip px-2 py-1 text-[11.5px] font-medium text-fg-2 hover:bg-hover hover:text-foreground disabled:opacity-50"
                    >
                      <RefreshCwIcon
                        className={cn(
                          "size-3",
                          pythonBusyId === selectedCustomer.id && "animate-spin",
                        )}
                      />
                      Re-run
                    </button>
                  </div>
                  <div className="rounded-control border border-border p-3">
                    <div className="flex items-center justify-between">
                      <StatusChip
                        tone={churnTone(
                          pythonScores[selectedCustomer.id]?.score ?? selectedCustomer.churnScore,
                        )}
                      >
                        <span className="tabular-nums">
                          {Math.round(
                            (pythonScores[selectedCustomer.id]?.score ??
                              selectedCustomer.churnScore) * 100,
                          )}
                          % 90-day churn risk
                        </span>
                      </StatusChip>
                      <span className="text-[11px] text-fg-3 tabular-nums">
                        {pythonScores[selectedCustomer.id] !== undefined
                          ? `churn_score.py · ${String(pythonScores[selectedCustomer.id]?.ms)}ms`
                          : "churn_score.py · warm"}
                      </span>
                    </div>
                    <ul className="mt-2.5 space-y-1 text-[12px] text-fg-2">
                      {selectedCustomer.churnDrivers.map((driver) => (
                        <li key={driver} className="flex items-start gap-1.5">
                          <span className="mt-1.5 size-1 shrink-0 rounded-full bg-fg-3" />
                          <span>{driver}</span>
                        </li>
                      ))}
                    </ul>
                    <div className="mt-2.5 flex items-center justify-between border-t border-line-faint pt-2 text-[11.5px] text-fg-3">
                      <span>Script estimate, not a governed metric</span>
                      <button
                        type="button"
                        onClick={() => {
                          onSdkEvent?.(
                            `dipper.actions.request("model.propose", { script: "functions/churn_score.py" })`,
                          );
                          onRequestAction({
                            command: "model.propose",
                            title: "Propose scheduled churn score model",
                            summary:
                              "Promote functions/churn_score.py into a reviewed nightly model so dashboards and reports can query churn risk consistently.",
                            payload: {
                              app_id: "retention-crm",
                              source_function: "functions/churn_score.py",
                              schedule: "Daily at 06:00 UTC",
                              target_dataset: "analytics.customer_churn_scores",
                            },
                            consequence:
                              "Opens a model review draft in Dipper for developer approval. Does not schedule or write to the warehouse until reviewed.",
                          });
                        }}
                        className="font-medium text-brand-strong hover:underline"
                      >
                        Propose model →
                      </button>
                    </div>
                  </div>
                </section>

                {/* Shared operational assignment (customer_assignments) */}
                {hasPersistence ? (
                  <section className="space-y-2.5">
                    <div className="flex items-center justify-between">
                      <h3 className="flex items-center gap-1.5 text-[12.5px] font-semibold">
                        <UserCheckIcon className="size-3.5 text-fg-3" />
                        Assignment &amp; stage
                      </h3>
                      <span className="text-[11px] text-fg-3">customer_assignments</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <SelectPill
                        label="Owner"
                        value={assignments[selectedCustomer.id]?.assignedTo ?? "Unassigned"}
                        options={OWNERS.map((owner) => ({ value: owner, label: owner }))}
                        onChange={(assignedTo) => {
                          onUpdateAssignment(selectedCustomer.id, { assignedTo });
                          onSdkEvent?.(
                            `dipper.tables.update("customer_assignments", { customer_id: "${selectedCustomer.id}", assigned_to: "${assignedTo}" })`,
                          );
                        }}
                      />
                      <SelectPill
                        label="Stage"
                        value={assignments[selectedCustomer.id]?.stage ?? "triage"}
                        options={availableStages.map((s) => ({ value: s.id, label: s.label }))}
                        onChange={(stage) => {
                          onUpdateAssignment(selectedCustomer.id, { stage });
                          onSdkEvent?.(
                            `dipper.tables.update("customer_assignments", { customer_id: "${selectedCustomer.id}", stage: "${stage}" })`,
                          );
                        }}
                      />
                    </div>
                  </section>
                ) : null}

                {/* Shared notes (customer_notes) */}
                {hasPersistence ? (
                  <section className="space-y-2.5">
                    <div className="flex items-center justify-between">
                      <h3 className="flex items-center gap-1.5 text-[12.5px] font-semibold">
                        <MessageSquarePlusIcon className="size-3.5 text-fg-3" />
                        Team notes
                      </h3>
                      <span className="text-[11px] text-fg-3">customer_notes</span>
                    </div>
                    <div className="space-y-2">
                      {notes
                        .filter((note) => note.customerId === selectedCustomer.id)
                        .map((note) => (
                          <div
                            key={note.id}
                            className="rounded-control bg-sunken px-3 py-2.5 text-[12.5px]"
                          >
                            <p className="text-foreground">{note.body}</p>
                            <p className="mt-1 text-[11px] text-fg-3">
                              {note.authorName} · {note.createdAt}
                            </p>
                          </div>
                        ))}
                    </div>
                    <div className="flex items-center gap-2">
                      <Input
                        value={noteDraft}
                        onChange={(e) => {
                          setNoteDraft(e.target.value);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            handleAddNote();
                          }
                        }}
                        placeholder={`Add note as ${persona.name.split(" ")[0] ?? persona.name}…`}
                        className="h-8 text-[12.5px]"
                      />
                      <Button
                        type="button"
                        size="sm"
                        disabled={noteDraft.trim() === ""}
                        onClick={handleAddNote}
                      >
                        Add
                      </Button>
                    </div>
                  </section>
                ) : null}

                {/* Governed purchase & Klaviyo timeline */}
                <section className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <h3 className="flex items-center gap-1.5 text-[12.5px] font-semibold">
                      <ClockIcon className="size-3.5 text-fg-3" />
                      Order &amp; engagement timeline
                    </h3>
                    <span className="text-[11px] text-fg-3">Governed reads</span>
                  </div>
                  <ol className="space-y-2.5 border-l border-border pl-3.5">
                    {selectedCustomer.timeline.map((event) => (
                      <li key={event.id} className="relative text-[12.5px]">
                        <span className="absolute -left-[19px] top-1.5 size-2 rounded-full border border-border-strong bg-card" />
                        <div className="flex items-center justify-between gap-2">
                          <span className="flex items-center gap-1.5 font-medium text-foreground">
                            {event.kind === "order" ? (
                              <ShoppingBagIcon className="size-3.5 text-fg-3" />
                            ) : event.kind === "email" ? (
                              <MailIcon className="size-3.5 text-info" />
                            ) : (
                              <ShieldAlertIcon className="size-3.5 text-warning" />
                            )}
                            {event.title}
                          </span>
                          {event.amount !== undefined ? (
                            <span className="font-medium tabular-nums text-foreground">
                              {event.amount < 0
                                ? `-${formatGBP(Math.abs(event.amount))}`
                                : formatGBP(event.amount)}
                            </span>
                          ) : null}
                        </div>
                        <p className="mt-0.5 text-[12px] text-fg-2">{event.detail}</p>
                        <p className="mt-0.5 text-[11px] text-fg-3 tabular-nums">{event.date}</p>
                      </li>
                    ))}
                  </ol>
                </section>
              </div>
            </aside>
          ) : null}
        </div>
      ) : effectiveTab === "segments" ? (
        <div className="flex min-h-0 flex-1 overflow-hidden">
          {/* Saved segments rail */}
          <aside className="flex w-64 shrink-0 flex-col border-r border-border bg-card">
            <div className="flex items-center justify-between border-b border-line-faint px-4 py-3">
              <span className="text-[12.5px] font-semibold text-foreground">Saved segments</span>
              <button
                type="button"
                onClick={() => {
                  setSelectedSegmentId("new");
                  setSegmentName("New retention segment");
                  setRootCombinator("AND");
                  setGroups([
                    {
                      id: `grp_${String(Date.now())}`,
                      combinator: "AND",
                      conditions: [
                        {
                          id: `cond_${String(Date.now())}`,
                          field: "lifetimeRevenue",
                          operator: "gt",
                          value: "500",
                        },
                      ],
                    },
                  ]);
                  setSegmentSavedFeedback(null);
                }}
                className="inline-flex h-7 items-center gap-1 rounded-chip px-2 text-[12px] font-medium text-fg-2 hover:bg-hover hover:text-foreground"
              >
                <PlusIcon className="size-3.5" />
                New
              </button>
            </div>
            <div className="min-h-0 flex-1 space-y-1 overflow-y-auto p-2">
              {segments.map((seg) => {
                const count = evaluateSegment(
                  permittedCustomers,
                  assignments,
                  seg.rootCombinator,
                  seg.groups,
                ).length;
                const active = seg.id === selectedSegmentId;
                return (
                  <button
                    key={seg.id}
                    type="button"
                    onClick={() => {
                      loadSegment(seg);
                    }}
                    className={cn(
                      "w-full rounded-control px-3 py-2.5 text-left transition-colors",
                      active ? "bg-selected text-foreground" : "hover:bg-hover",
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-[13px] font-medium">{seg.name}</span>
                      <span className="rounded-full bg-card px-2 py-0.5 text-[11px] font-medium tabular-nums text-fg-2">
                        {count}
                      </span>
                    </div>
                    <p className="mt-0.5 truncate text-[11.5px] text-fg-3">
                      By {seg.ownerName} · {seg.updatedAt}
                    </p>
                  </button>
                );
              })}
            </div>
            <div className="border-t border-line-faint px-4 py-3 text-[11.5px] text-fg-3">
              Rules are saved in <span className="font-medium text-fg-2">segments</span> and
              evaluated live per viewer — never as a static copy of customer rows.
            </div>
          </aside>

          {/* Visual rule builder + live matches */}
          <div className="min-h-0 flex-1 overflow-y-auto p-5">
            <div className="mx-auto max-w-4xl space-y-5">
              {/* Segment title + live metrics */}
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="min-w-0 flex-1 space-y-1">
                  <label className="sr-only" htmlFor={segmentNameId}>
                    Segment name
                  </label>
                  <Input
                    id={segmentNameId}
                    value={segmentName}
                    onChange={(e) => {
                      setSegmentName(e.target.value);
                      setSegmentSavedFeedback(null);
                    }}
                    className="h-9 max-w-md border-transparent bg-transparent px-1 text-[18px] font-semibold tracking-tight hover:border-border focus-visible:bg-card"
                  />
                  <p className="px-1 text-[12.5px] text-fg-3">
                    Saved by {activeSavedSegment.ownerName} · Evaluates against your permitted
                    datasets
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  {segmentSavedFeedback !== null ? (
                    <span className="text-[12px] font-medium text-good">
                      {segmentSavedFeedback}
                    </span>
                  ) : null}
                  {hasPersistence ? (
                    <Button type="button" size="sm" onClick={handleSaveCurrentSegment}>
                      Save segment
                    </Button>
                  ) : (
                    <StatusChip tone="bg-neutral-bg text-neutral">
                      Add tables to save segments
                    </StatusChip>
                  )}
                </div>
              </div>

              {/* Live match summary */}
              <div className="grid grid-cols-3 divide-x divide-border rounded-card border border-border bg-card shadow-card">
                <div className="px-4 py-3.5">
                  <p className="text-[12px] text-fg-3">Matching customers</p>
                  <p className="mt-0.5 text-[24px] font-bold tracking-tight tabular-nums">
                    {segmentMatches.length}
                  </p>
                  <p className="mt-0.5 text-[11.5px] text-fg-3">
                    {hiddenSegmentMatches > 0
                      ? `${String(hiddenSegmentMatches)} outside your UK scope`
                      : `of ${String(permittedCustomers.length)} accessible`}
                  </p>
                </div>
                <div className="px-4 py-3.5">
                  <p className="text-[12px] text-fg-3">Historical LTV in segment</p>
                  <p className="mt-0.5 text-[24px] font-bold tracking-tight tabular-nums">
                    {formatGBP(segmentRevenue)}
                  </p>
                  <p className="mt-0.5 text-[11.5px] text-fg-3">Governed Cube measure</p>
                </div>
                <div className="px-4 py-3.5">
                  <p className="text-[12px] text-fg-3">Evaluation mode</p>
                  <p className="mt-1 flex items-center gap-1.5 text-[13px] font-semibold text-foreground">
                    <SparklesIcon className="size-3.5 text-info" />
                    Live rule definition
                  </p>
                  <p className="mt-1 text-[11.5px] text-fg-3">
                    Reopen anytime · no outbound sync in v1
                  </p>
                </div>
              </div>

              {/* Nested AND/OR Rule Builder */}
              <div className="rounded-card border border-border bg-card p-4 shadow-card">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line-faint pb-3">
                  <div className="flex items-center gap-2 text-[13px]">
                    <span className="font-medium text-foreground">Match customers meeting</span>
                    <Segmented
                      look="edit"
                      label="Top-level rule combinator"
                      choices={[
                        { value: "AND", label: "ALL groups (AND)" },
                        { value: "OR", label: "ANY group (OR)" },
                      ]}
                      value={rootCombinator}
                      onChange={(next) => {
                        setRootCombinator(next);
                        setSegmentSavedFeedback(null);
                      }}
                    />
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="gap-1 text-fg-2 hover:text-foreground"
                    onClick={addGroup}
                  >
                    <PlusIcon className="size-3.5" />
                    Add rule group
                  </Button>
                </div>

                <div className="mt-3 space-y-3">
                  {groups.map((group, groupIndex) => (
                    <div key={group.id} className="space-y-2">
                      {groupIndex > 0 ? (
                        <div className="flex items-center gap-2 pl-2">
                          <span className="rounded-full bg-sunken px-2 py-0.5 text-[11px] font-semibold text-fg-2">
                            {rootCombinator}
                          </span>
                          <div className="h-px flex-1 bg-line-faint" />
                        </div>
                      ) : null}

                      <div className="rounded-control bg-sunken p-3">
                        <div className="mb-2.5 flex items-center justify-between">
                          <div className="flex items-center gap-2 text-[12px] text-fg-2">
                            <span className="font-medium">Group {groupIndex + 1}</span>
                            <span>matches</span>
                            <Segmented
                              look="edit"
                              label={`Group ${String(groupIndex + 1)} combinator`}
                              choices={[
                                { value: "AND", label: "AND" },
                                { value: "OR", label: "OR" },
                              ]}
                              value={group.combinator}
                              onChange={(combinator) => {
                                setGroups((prev) =>
                                  prev.map((g) =>
                                    g.id === group.id ? { ...g, combinator } : g,
                                  ),
                                );
                                setSegmentSavedFeedback(null);
                              }}
                            />
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              addCondition(group.id);
                            }}
                            className="inline-flex items-center gap-1 rounded-chip px-2 py-1 text-[12px] font-medium text-fg-2 hover:bg-hover hover:text-foreground"
                          >
                            <PlusIcon className="size-3.5" />
                            Add condition
                          </button>
                        </div>

                        <div className="space-y-2">
                          {group.conditions.map((cond) => {
                            const meta = FIELD_META[cond.field];
                            return (
                              <div
                                key={cond.id}
                                className="flex flex-wrap items-center gap-2"
                              >
                                <SelectPill
                                  value={cond.field}
                                  options={RULE_FIELDS.map((key) => ({
                                    value: key,
                                    label: FIELD_META[key].label,
                                  }))}
                                  onChange={(field) => {
                                    const nextMeta = FIELD_META[field];
                                    updateCondition(group.id, cond.id, {
                                      field,
                                      operator: nextMeta.kind === "number" ? "gt" : "eq",
                                      value: nextMeta.defaultValue,
                                    });
                                  }}
                                />

                                <SelectPill
                                  value={cond.operator}
                                  options={
                                    meta.kind === "number"
                                      ? [
                                          { value: "gt", label: OPERATOR_LABELS.gt },
                                          { value: "lt", label: OPERATOR_LABELS.lt },
                                          { value: "eq", label: OPERATOR_LABELS.eq },
                                        ]
                                      : [{ value: "eq", label: OPERATOR_LABELS.eq }]
                                  }
                                  onChange={(operator) => {
                                    updateCondition(group.id, cond.id, { operator });
                                  }}
                                />

                                {meta.kind === "number" ? (
                                  <Input
                                    type="number"
                                    value={cond.value}
                                    onChange={(e) => {
                                      updateCondition(group.id, cond.id, { value: e.target.value });
                                    }}
                                    className="h-8 w-28 bg-card text-[12.5px] tabular-nums"
                                  />
                                ) : (
                                  <SelectPill
                                    value={cond.value}
                                    options={(meta.options ?? []).map((opt) => ({
                                      value: opt,
                                      label:
                                        opt === "true"
                                          ? "Yes"
                                          : opt === "false"
                                            ? "No"
                                            : opt,
                                    }))}
                                    onChange={(value) => {
                                      updateCondition(group.id, cond.id, { value });
                                    }}
                                  />
                                )}

                                <Button
                                  type="button"
                                  size="icon"
                                  variant="ghost"
                                  aria-label="Remove condition"
                                  className="size-8 text-fg-3 hover:text-destructive"
                                  onClick={() => {
                                    removeCondition(group.id, cond.id);
                                  }}
                                >
                                  <Trash2Icon className="size-3.5" />
                                </Button>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Matching customers preview */}
              <div className="rounded-card border border-border bg-card shadow-card">
                <div className="flex items-center justify-between border-b border-line-faint px-4 py-3">
                  <h3 className="flex items-center gap-2 text-[13px] font-semibold">
                    <UsersIcon className="size-4 text-fg-3" />
                    Matching customers ({segmentMatches.length})
                  </h3>
                  <span className="text-[12px] text-fg-3">
                    Click any customer to inspect in Directory
                  </span>
                </div>
                {segmentMatches.length === 0 ? (
                  <p className="px-4 py-8 text-center text-[13px] text-fg-3">
                    No accessible customers match these rules right now.
                  </p>
                ) : (
                  <table className="w-full border-collapse text-left text-[13px]">
                    <thead className="border-b border-line-faint text-[11.5px] font-medium text-fg-3">
                      <tr>
                        <th className="py-2 pl-4 pr-3 font-medium">Customer</th>
                        <th className="px-3 py-2 font-medium">Region</th>
                        <th className="px-3 py-2 text-right font-medium">LTV</th>
                        <th className="px-3 py-2 text-right font-medium">Orders</th>
                        <th className="px-3 py-2 text-right font-medium">Days quiet</th>
                        <th className="py-2 pl-3 pr-4 font-medium">Owner</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line-faint">
                      {segmentMatches.map((customer) => (
                        <tr
                          key={customer.id}
                          onClick={() => {
                            setSelectedCustomerId(customer.id);
                            setActiveTab("directory");
                          }}
                          className="cursor-pointer hover:bg-hover"
                        >
                          <td className="py-2.5 pl-4 pr-3">
                            <span className="font-medium text-foreground">{customer.name}</span>
                            <span className="ml-2 text-[12px] text-fg-3">{customer.company}</span>
                          </td>
                          <td className="px-3 py-2.5 text-fg-2">{customer.region}</td>
                          <td className="px-3 py-2.5 text-right font-medium tabular-nums">
                            {formatGBP(customer.lifetimeRevenue)}
                          </td>
                          <td className="px-3 py-2.5 text-right tabular-nums text-fg-2">
                            {customer.orderCount}
                          </td>
                          <td className="px-3 py-2.5 text-right tabular-nums text-fg-2">
                            {customer.daysSinceLastOrder}d
                          </td>
                          <td className="py-2.5 pl-3 pr-4 text-fg-2">
                            {assignments[customer.id]?.assignedTo ?? "Unassigned"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          </div>
        </div>
      ) : (
        /* Wholesale Kanban board (added in v2) */
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden p-5">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="flex items-center gap-2 text-[16px] font-semibold tracking-tight">
                <KanbanIcon className="size-4 text-fg-3" />
                Wholesale outreach board
                <Tag tone="accent">Added in v2</Tag>
              </h2>
              <p className="mt-0.5 text-[12.5px] text-fg-3">
                Moving a card updates <span className="font-medium text-fg-2">customer_assignments</span>{" "}
                directly. Reverting app code to v1 hides this view while preserving every assignment
                and note.
              </p>
            </div>
          </div>

          <div className="grid min-h-0 flex-1 grid-cols-5 gap-3 overflow-x-auto pb-2">
            {STAGES.map((stage) => {
              const cards = permittedCustomers.filter(
                (c) =>
                  c.channel === "Wholesale" &&
                  (assignments[c.id]?.stage ?? "triage") === stage.id,
              );
              const nextStage =
                STAGES[Math.min(STAGES.length - 1, STAGES.findIndex((s) => s.id === stage.id) + 1)];
              return (
                <div
                  key={stage.id}
                  className="flex min-w-52 flex-col rounded-card bg-sunken p-2.5"
                >
                  <div className="mb-2.5 flex items-center justify-between px-1">
                    <div className="flex items-center gap-1.5">
                      <StatusChip tone={stage.tone}>{stage.label}</StatusChip>
                    </div>
                    <span className="text-[12px] font-medium tabular-nums text-fg-3">
                      {cards.length}
                    </span>
                  </div>

                  <div className="min-h-0 flex-1 space-y-2 overflow-y-auto">
                    {cards.map((customer) => {
                      const assignment = assignments[customer.id];
                      const noteCount = notes.filter((n) => n.customerId === customer.id).length;
                      return (
                        <div
                          key={customer.id}
                          className="rounded-control border border-border bg-card p-3 shadow-card"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <p className="text-[13px] font-semibold text-foreground">
                                {customer.company}
                              </p>
                              <p className="text-[12px] text-fg-2">{customer.name}</p>
                            </div>
                            <span className="text-[12px] font-semibold tabular-nums">
                              {formatGBP(customer.lifetimeRevenue)}
                            </span>
                          </div>
                          <div className="mt-2 flex items-center justify-between text-[11.5px] text-fg-3">
                            <span>{assignment?.assignedTo ?? "Unassigned"}</span>
                            <span className="tabular-nums">
                              {customer.daysSinceLastOrder}d quiet · {noteCount} notes
                            </span>
                          </div>
                          {nextStage !== undefined && nextStage.id !== stage.id ? (
                            <div className="mt-2.5 border-t border-line-faint pt-2">
                              <button
                                type="button"
                                onClick={() => {
                                  onUpdateAssignment(customer.id, { stage: nextStage.id });
                                  onSdkEvent?.(
                                    `dipper.tables.update("customer_assignments", { customer_id: "${customer.id}", stage: "${nextStage.id}" })`,
                                  );
                                }}
                                className="inline-flex items-center gap-1 text-[11.5px] font-medium text-brand-strong hover:underline"
                              >
                                Move to {nextStage.label}
                                <ArrowRightIcon className="size-3" />
                              </button>
                            </div>
                          ) : null}
                        </div>
                      );
                    })}
                    {cards.length === 0 ? (
                      <div className="rounded-control border border-dashed border-border px-3 py-5 text-center text-[12px] text-fg-3">
                        No wholesale accounts here
                      </div>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
