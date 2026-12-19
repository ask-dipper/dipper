// PROTOTYPE: Dipper host shell, Chat-to-Preview split, Publish/Capabilities/Versions dialogs,
// Host-owned Action Confirmation dialog, and Apps catalog preview for Custom Apps.
import {
  AppWindowIcon,
  ArrowLeftIcon,
  CheckCircle2Icon,
  ChevronDownIcon,
  Code2Icon,
  CompassIcon,
  CpuIcon,
  DatabaseIcon,
  GitForkIcon,
  HistoryIcon,
  HomeIcon,
  LayoutGridIcon,
  LockIcon,
  Maximize2Icon,
  MessageCircleIcon,
  Minimize2Icon,
  PlusIcon,
  RotateCcwIcon,
  SearchIcon,
  SendIcon,
  SheetIcon,
  ShieldCheckIcon,
  SparklesIcon,
  TerminalIcon,
  UsersIcon,
  XIcon,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button } from "../../vendor/shadcn/button.tsx";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../vendor/shadcn/dialog.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../../vendor/shadcn/dropdown-menu.tsx";
import { Input } from "../../vendor/shadcn/input.tsx";
import { cn } from "../../vendor/shadcn/utils.ts";
import { Bird } from "../brand/bird.tsx";
import { DraftMark } from "../components/draft-mark.tsx";
import { Tile } from "../components/look.tsx";
import { MENU, MENU_ITEM } from "../components/more-menu.tsx";
import { StatusChip } from "../components/status-chip.tsx";
import { Tag } from "../components/tag.tsx";
import {
  BfcmScenarioLab,
  INITIAL_BFCM_SCENARIOS,
  type BfcmScenario,
} from "./custom-apps-bfcm.tsx";
import { RetentionCrm, type CrmTab, type PersonalViewPref } from "./custom-apps-crm.tsx";
import {
  BFCM_CAPABILITIES,
  CAPABILITIES,
  CHAT_SCRIPT_STEPS,
  CUSTOMERS,
  INITIAL_ASSIGNMENTS,
  INITIAL_NOTES,
  INITIAL_SEGMENTS,
  PERSONAS,
  VERSION_HISTORY,
  formatGBP,
  type CustomerAssignment,
  type CustomerNote,
  type HostActionRequest,
  type Persona,
  type PersonaId,
  type SavedSegment,
  type StageId,
} from "./custom-apps-data.ts";

type PrototypeStage = "chat-preview" | "app" | "apps-catalog";
type PrototypeAppId = "crm" | "bfcm";

export interface CustomAppsPrototypeProps {
  readonly initialStage?: PrototypeStage;
  readonly initialApp?: PrototypeAppId;
  readonly initialPersona?: PersonaId;
  readonly initialChatStep?: number;
  readonly initialVersion?: 1 | 2;
  readonly initialDraftV2?: boolean;
  readonly initialOpenReview?: boolean;
  readonly initialOpenVersions?: boolean;
  readonly initialFullscreen?: boolean;
  readonly initialCrmTab?: CrmTab;
  readonly initialChatOpen?: boolean;
}

interface DockMessage {
  readonly id: string;
  readonly role: "user" | "assistant";
  readonly text: string;
  readonly note?: string;
}

function initials(name: string): string {
  return name
    .split(" ")
    .map((part) => part[0] ?? "")
    .join("")
    .slice(0, 2)
    .toUpperCase();
}

export function CustomAppsPrototype({
  initialStage = "app",
  initialApp = "crm",
  initialPersona = "maya",
  initialChatStep = 3,
  initialVersion = 1,
  initialDraftV2 = false,
  initialOpenReview = false,
  initialOpenVersions = false,
  initialFullscreen = false,
  initialCrmTab = "directory",
  initialChatOpen = false,
}: CustomAppsPrototypeProps): ReactNode {
  const [stage, setStage] = useState<PrototypeStage>(initialStage);
  const [activeApp, setActiveApp] = useState<PrototypeAppId>(initialApp);
  const [personaId, setPersonaId] = useState<PersonaId>(initialPersona);
  const [chatStep, setChatStep] = useState<number>(initialChatStep);

  // Published code version vs. active draft
  const [publishedVersion, setPublishedVersion] = useState<1 | 2>(initialVersion);
  const [hasDraftV2, setHasDraftV2] = useState<boolean>(initialDraftV2);
  const [fullscreen, setFullscreen] = useState<boolean>(initialFullscreen);
  const [chatOpen, setChatOpen] = useState<boolean>(initialChatOpen);

  // Host dialogs & drawers
  const [reviewOpen, setReviewOpen] = useState<boolean>(initialOpenReview);
  const [versionsOpen, setVersionsOpen] = useState<boolean>(initialOpenVersions);
  const [capabilitiesOpen, setCapabilitiesOpen] = useState<boolean>(false);
  const [pendingAction, setPendingAction] = useState<HostActionRequest | null>(null);
  const [bridgeOpen, setBridgeOpen] = useState<boolean>(false);

  // Shared operational app records (survive code publish & rollback!)
  const [notes, setNotes] = useState<readonly CustomerNote[]>(INITIAL_NOTES);
  const [assignments, setAssignments] =
    useState<Record<string, CustomerAssignment>>(INITIAL_ASSIGNMENTS);
  const [segments, setSegments] = useState<readonly SavedSegment[]>(INITIAL_SEGMENTS);
  const [bfcmScenarios, setBfcmScenarios] =
    useState<readonly BfcmScenario[]>(INITIAL_BFCM_SCENARIOS);

  // Per-user personal preferences (isolated by persona!)
  const [personalViews, setPersonalViews] = useState<Partial<Record<PersonaId, PersonalViewPref>>>(
    {},
  );

  // Live SDK bridge log & toast notice
  const [sdkLog, setSdkLog] = useState<readonly { readonly id: string; readonly text: string }[]>([
    {
      id: "init_1",
      text: 'dipper.dataset("customers.directory") → scoped to viewer policy',
    },
    {
      id: "init_2",
      text: 'dipper.tables.find("customer_assignments") → 12 records',
    },
  ]);
  const [toast, setToast] = useState<string | null>(null);

  // App-side chat dock messages
  const [dockInput, setDockInput] = useState("");
  const [dockMessages, setDockMessages] = useState<readonly DockMessage[]>([
    {
      id: "m1",
      role: "assistant",
      text: "You're viewing Retention CRM. Ask me about the team's notes and assignments, or ask to change the app's interface or tables.",
    },
  ]);

  const persona: Persona =
    PERSONAS.find((p) => p.id === personaId) ??
    PERSONAS[0] ?? {
      id: "maya",
      name: "Maya Chen",
      email: "maya@acme.com",
      role: "editor",
      roleLabel: "Editor · Admin",
      scopeLabel: "All regions · Full PII",
      allowedRegions: ["UK", "US", "EU"],
      canSeeEmail: true,
      canEditApp: true,
      canApproveActions: true,
    };

  const showToast = (message: string) => {
    setToast(message);
    window.setTimeout(() => {
      setToast((curr) => (curr === message ? null : curr));
    }, 4200);
  };

  const pushSdkEvent = (text: string) => {
    setSdkLog((prev) => [{ id: `${String(Date.now())}_${String(prev.length)}`, text }, ...prev].slice(0, 12));
  };

  // Viewers always see the published version, never an unpublished editor draft.
  const isBfcm = activeApp === "bfcm";
  const activeAppTitle = isBfcm ? "BFCM Margin Lab" : "Retention CRM";
  const activeAppSlug = isBfcm ? "bfcm-margin-lab" : "retention-crm";
  const activeCapabilities = isBfcm ? BFCM_CAPABILITIES : CAPABILITIES;
  const viewingDraft = !isBfcm && hasDraftV2 && persona.canEditApp;
  const activeHasWholesaleKanban = viewingDraft || publishedVersion === 2;
  const activeVersionLabel = isBfcm ? "v1" : viewingDraft ? "Draft → v2" : `v${String(publishedVersion)}`;

  const fallbackChatScript = {
    step: 1,
    label: "1. Start with analysis",
    prompt: "",
    previewState: "analysis" as const,
    turns: [],
  };
  const currentChatScript =
    CHAT_SCRIPT_STEPS.find((s) => s.step === chatStep) ?? CHAT_SCRIPT_STEPS[0] ?? fallbackChatScript;

  const handleAddNote = (customerId: string, body: string) => {
    const entry: CustomerNote = {
      id: `note_${String(Date.now())}`,
      customerId,
      authorName: persona.name,
      authorEmail: persona.email,
      body,
      createdAt: "Just now",
    };
    setNotes((prev) => [entry, ...prev]);
    showToast(`Saved note to customer_notes as ${persona.name}.`);
  };

  const handleUpdateAssignment = (
    customerId: string,
    patch: { readonly assignedTo?: string; readonly stage?: StageId },
  ) => {
    setAssignments((prev) => {
      const existing = prev[customerId] ?? {
        customerId,
        assignedTo: "Unassigned",
        stage: "triage" as const,
        updatedAt: "Just now",
        updatedBy: persona.email,
      };
      return {
        ...prev,
        [customerId]: {
          ...existing,
          assignedTo: patch.assignedTo ?? existing.assignedTo,
          stage: patch.stage ?? existing.stage,
          updatedAt: "Just now",
          updatedBy: persona.email,
        },
      };
    });
  };

  const handleSaveSegment = (saved: SavedSegment) => {
    setSegments((prev) => {
      const exists = prev.some((s) => s.id === saved.id);
      return exists ? prev.map((s) => (s.id === saved.id ? saved : s)) : [saved, ...prev];
    });
    showToast(`Saved "${saved.name}" rule to segments table.`);
  };

  const handleSaveBfcmScenario = (saved: BfcmScenario) => {
    setBfcmScenarios((prev) => [...prev, saved]);
    showToast(`Saved "${saved.name}" to bfcm_scenarios table.`);
  };

  const handlePublishDraftV2 = () => {
    setPublishedVersion(2);
    setHasDraftV2(false);
    setReviewOpen(false);
    pushSdkEvent('dipper.app.publish("retention-crm", { version: 2, migration: "additive" })');
    showToast("Published Retention CRM v2. Existing notes, assignments, and segments preserved.");
  };

  const handleRevertToV1 = () => {
    setPublishedVersion(1);
    setHasDraftV2(false);
    setVersionsOpen(false);
    pushSdkEvent('dipper.app.revert("retention-crm", { targetVersion: 1, keepData: true })');
    showToast(
      `Reverted code to v1. All ${String(notes.length)} notes, 12 assignments, and ${String(segments.length)} segments kept intact.`,
    );
  };

  const runSarahQueryInChat = () => {
    const allowed = CUSTOMERS.filter((c) => persona.allowedRegions.includes(c.region));
    const matches = allowed.filter(
      (c) =>
        assignments[c.id]?.assignedTo === "Sarah Park" &&
        c.lifetimeRevenue > 500 &&
        c.daysSinceLastOrder > 90,
    );
    const list =
      matches.length === 0
        ? "none within your current region permissions."
        : matches
            .map((c) => `${c.name} (${c.company}, ${formatGBP(c.lifetimeRevenue)}, ${String(c.daysSinceLastOrder)}d quiet)`)
            .join("; ");
    setDockMessages((prev) => [
      ...prev,
      {
        id: `u_${String(Date.now())}`,
        role: "user",
        text: "Find Sarah's assigned customers with over £500 lifetime revenue and no order in 90 days.",
      },
      {
        id: `a_${String(Date.now() + 1)}`,
        role: "assistant",
        note: `Read customer_assignments + customers.directory as ${persona.name} (${persona.scopeLabel})`,
        text: `Found ${String(matches.length)} matching account${matches.length === 1 ? "" : "s"}: ${list}`,
      },
    ]);
    pushSdkEvent('chat → dipper.tables.find("customer_assignments", { assigned_to: "Sarah Park" })');
  };

  const requestKanbanEditInChat = () => {
    if (!persona.canEditApp) {
      setDockMessages((prev) => [
        ...prev,
        {
          id: `u_${String(Date.now())}`,
          role: "user",
          text: "Add a wholesale kanban board and an 'Awaiting samples' stage.",
        },
        {
          id: `a_${String(Date.now() + 1)}`,
          role: "assistant",
          note: "Blocked · Viewer role cannot edit app code",
          text: "You have Viewer access on Retention CRM. Ask an editor (Maya or Sarah) to start a draft with this change.",
        },
      ]);
      return;
    }
    setHasDraftV2(true);
    setDockMessages((prev) => [
      ...prev,
      {
        id: `u_${String(Date.now())}`,
        role: "user",
        text: "Add a wholesale kanban board and an 'Awaiting samples' stage.",
      },
      {
        id: `a_${String(Date.now() + 1)}`,
        role: "assistant",
        note: "Draft v2 created · additive schema update on tables/assignments.yaml",
        text: "Updated the draft with a new Wholesale board tab and the 'Awaiting samples' stage. Try moving a card — then click Review to inspect capabilities and publish v2.",
      },
    ]);
    pushSdkEvent('dipper.app.draft("retention-crm", { add: ["WholesaleBoard.tsx", "stage:awaiting_samples"] })');
  };

  const handleDockSend = () => {
    const trimmed = dockInput.trim();
    if (trimmed === "") {
      return;
    }
    setDockInput("");
    if (trimmed.toLowerCase().includes("kanban") || trimmed.toLowerCase().includes("sample")) {
      requestKanbanEditInChat();
      return;
    }
    if (trimmed.toLowerCase().includes("sarah")) {
      runSarahQueryInChat();
      return;
    }
    setDockMessages((prev) => [
      ...prev,
      { id: `u_${String(Date.now())}`, role: "user", text: trimmed },
      {
        id: `a_${String(Date.now() + 1)}`,
        role: "assistant",
        note: `Using Retention CRM's governed datasets & 3 shared tables as ${persona.name}`,
        text: `Checked your current Retention CRM state (${String(notes.length)} team notes, ${String(segments.length)} saved segments). Try one of the quick actions below to test live table queries or a Draft v2 edit.`,
      },
    ]);
  };

  const activeStepSummary =
    stage === "chat-preview"
      ? "Chat → Artifact preview"
      : stage === "apps-catalog"
        ? "Apps catalog"
        : isBfcm
          ? "BFCM Margin Lab (bespoke CSS · zero Dipper tokens)"
          : viewingDraft
            ? "Retention CRM (Draft v2)"
            : `Retention CRM (v${String(publishedVersion)})`;

  return (
    <div className="relative flex h-screen min-h-[720px] flex-col overflow-hidden bg-background text-foreground">
      {/* Dipper Top Bar (hidden only in immersive fullscreen mode) */}
      {!fullscreen ? (
        <header className="flex h-14 shrink-0 items-center justify-between gap-4 border-b border-border bg-card px-4">
          <div className="flex min-w-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                setStage("apps-catalog");
              }}
              aria-label="Dipper home"
              className="mr-1 flex size-8 items-center justify-center rounded-control hover:bg-hover"
            >
              <Bird size={26} />
            </button>
            <button
              type="button"
              onClick={() => {
                setStage("chat-preview");
              }}
              className={cn(
                "relative flex h-8 items-center gap-1.5 rounded-control px-2.5 text-[13px] font-medium transition-colors",
                stage === "chat-preview"
                  ? "text-brand-strong"
                  : "text-fg-2 hover:bg-hover hover:text-foreground",
              )}
            >
              <HomeIcon className="size-4" />
              Chat &amp; preview
              {stage === "chat-preview" ? (
                <span className="absolute inset-x-2.5 -bottom-3 h-0.5 rounded-full bg-brand" />
              ) : null}
            </button>
            <button
              type="button"
              onClick={() => {
                setStage("apps-catalog");
              }}
              className={cn(
                "relative flex h-8 items-center gap-1.5 rounded-control px-2.5 text-[13px] font-medium transition-colors",
                stage === "apps-catalog" || stage === "app"
                  ? "text-brand-strong"
                  : "text-fg-2 hover:bg-hover hover:text-foreground",
              )}
            >
              <LayoutGridIcon className="size-4" />
              Apps
              {stage === "apps-catalog" || stage === "app" ? (
                <span className="absolute inset-x-2.5 -bottom-3 h-0.5 rounded-full bg-brand" />
              ) : null}
            </button>
            <span className="flex h-8 items-center gap-1.5 rounded-control px-2.5 text-[13px] font-medium text-fg-3">
              <CompassIcon className="size-4" />
              Discover
            </span>
          </div>

          <div className="hidden h-8 w-64 items-center gap-2 rounded-control border border-border bg-background px-3 text-[12.5px] text-fg-3 md:flex">
            <SearchIcon className="size-3.5" />
            <span>Search apps, metrics, context…</span>
          </div>

          <div className="flex items-center gap-2">
            {stage === "app" ? (
              <button
                type="button"
                aria-pressed={chatOpen}
                onClick={() => {
                  setChatOpen((prev) => !prev);
                }}
                className={cn(
                  "flex h-8 items-center gap-1.5 rounded-control px-2.5 text-[13px] font-medium transition-colors",
                  chatOpen
                    ? "bg-brand-tint text-brand-strong"
                    : "text-fg-2 hover:bg-hover hover:text-foreground",
                )}
              >
                <MessageCircleIcon className="size-4" />
                Ask
              </button>
            ) : null}

            {/* Persona switcher in the avatar slot so permissions can be tested live */}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  className="flex h-8 items-center gap-2 rounded-control border border-border bg-card pl-1.5 pr-2.5 text-[12.5px] font-medium text-foreground hover:bg-hover"
                >
                  <span className="flex size-5 items-center justify-center rounded-full bg-selected text-[10.5px] font-semibold text-foreground">
                    {initials(persona.name)}
                  </span>
                  <span className="max-w-28 truncate">{persona.name}</span>
                  <ChevronDownIcon className="size-3.5 text-fg-3" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className={cn(MENU, "w-72")}>
                <DropdownMenuLabel className="px-2.5 py-1.5 text-[11.5px] font-medium text-fg-3">
                  Switch viewer / persona to test permissions
                </DropdownMenuLabel>
                <DropdownMenuSeparator />
                {PERSONAS.map((candidate) => (
                  <DropdownMenuItem
                    key={candidate.id}
                    className={cn(MENU_ITEM, "flex-col items-start gap-0.5 py-2")}
                    onSelect={() => {
                      setPersonaId(candidate.id);
                      pushSdkEvent(
                        `dipper.user.current → ${candidate.email} (${candidate.scopeLabel})`,
                      );
                    }}
                  >
                    <div className="flex w-full items-center justify-between">
                      <span className="font-medium text-foreground">{candidate.name}</span>
                      <StatusChip
                        tone={
                          candidate.role === "viewer"
                            ? "bg-info-bg text-info"
                            : "bg-sunken text-fg-2"
                        }
                      >
                        {candidate.roleLabel}
                      </StatusChip>
                    </div>
                    <span className="text-[11.5px] text-fg-3">{candidate.scopeLabel}</span>
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </header>
      ) : null}

      {/* STAGE 1: Chat -> Interactive Artifact Preview */}
      {stage === "chat-preview" ? (
        <div className="flex min-h-0 flex-1 overflow-hidden">
          {/* Left: Dipper Chat conversation */}
          <section
            aria-label="Dipper chat"
            className={cn(
              "flex min-h-0 flex-col border-r border-border bg-card",
              currentChatScript.previewState === "analysis" ? "mx-auto w-full max-w-3xl border-x" : "w-[410px] shrink-0",
            )}
          >
            {/* Step switcher so the user can step cleanly through the 1->2->3 progression */}
            <div className="flex items-center justify-between gap-2 border-b border-line-faint px-4 py-2.5">
              <div className="flex items-center gap-1.5">
                {CHAT_SCRIPT_STEPS.map((item) => (
                  <button
                    key={item.step}
                    type="button"
                    onClick={() => {
                      setChatStep(item.step);
                    }}
                    className={cn(
                      "rounded-chip px-2.5 py-1 text-[12px] font-medium transition-colors",
                      chatStep === item.step
                        ? "bg-selected text-foreground"
                        : "text-fg-2 hover:bg-hover hover:text-foreground",
                    )}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Turns */}
            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4">
              {currentChatScript.turns.map((turn) => (
                <div
                  key={turn.id}
                  className={cn("flex flex-col gap-1.5", turn.role === "user" && "items-end")}
                >
                  {turn.toolNote !== undefined ? (
                    <span className="inline-flex items-center gap-1.5 text-[11.5px] text-fg-3">
                      <SparklesIcon className="size-3" />
                      {turn.toolNote}
                    </span>
                  ) : null}
                  <div
                    className={cn(
                      "max-w-[92%] rounded-card px-3.5 py-2.5 text-[13px] leading-relaxed",
                      turn.role === "user"
                        ? "bg-bubble text-foreground"
                        : "bg-sunken text-foreground",
                    )}
                  >
                    {turn.text}
                  </div>
                  {turn.artifactCard !== undefined ? (
                    <div className="mt-1 flex w-full max-w-[92%] items-center justify-between gap-3 rounded-control border border-border bg-card px-3 py-2.5 shadow-card">
                      <div className="flex min-w-0 items-center gap-2.5">
                        <Tile look={{ icon: "users", color: "teal" }} />
                        <div className="min-w-0">
                          <p className="truncate text-[13px] font-semibold text-foreground">
                            {turn.artifactCard.title}
                          </p>
                          <p className="truncate text-[11.5px] text-fg-3">
                            {turn.artifactCard.subtitle}
                          </p>
                        </div>
                      </div>
                      <StatusChip tone="bg-info-bg text-info">
                        {turn.artifactCard.badge}
                      </StatusChip>
                    </div>
                  ) : null}
                </div>
              ))}

              {/* Next natural step prompt */}
              {chatStep < 3 ? (
                <div className="rounded-control border border-dashed border-border p-3">
                  <p className="text-[11.5px] font-medium text-fg-3">Next step in the flow</p>
                  <button
                    type="button"
                    onClick={() => {
                      setChatStep(chatStep + 1);
                    }}
                    className="mt-1.5 flex w-full items-center justify-between gap-2 rounded-control bg-hover px-3 py-2 text-left text-[12.5px] font-medium text-foreground hover:bg-selected"
                  >
                    <span>{CHAT_SCRIPT_STEPS[chatStep]?.prompt}</span>
                    <SendIcon className="size-3.5 shrink-0 text-brand-strong" />
                  </button>
                </div>
              ) : (
                <div className="rounded-control border border-border bg-background p-3">
                  <p className="text-[12px] font-medium text-foreground">
                    Ready for the retention team?
                  </p>
                  <p className="mt-0.5 text-[12px] text-fg-3">
                    Save this preview as a shared full-page app in Dipper with version history and
                    per-viewer permissions.
                  </p>
                  <div className="mt-2.5 flex items-center gap-2">
                    <Button
                      type="button"
                      size="sm"
                      onClick={() => {
                        setStage("app");
                        setPublishedVersion(1);
                        setHasDraftV2(false);
                        showToast("Saved & published Retention CRM (v1) to Apps.");
                      }}
                    >
                      Save &amp; publish as app
                    </Button>
                  </div>
                </div>
              )}
            </div>
          </section>

          {/* Right: Live Isolated Artifact Preview Pane (appears on step 2 & 3) */}
          {currentChatScript.previewState !== "analysis" ? (
            <section
              aria-label="Custom app preview"
              className="flex min-w-0 flex-1 flex-col overflow-hidden bg-background"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-card px-4 py-2.5">
                <div className="flex items-center gap-2.5">
                  <Tile look={{ icon: "users", color: "teal" }} />
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-[14px] font-semibold">Retention CRM</span>
                      <StatusChip tone="bg-warning-bg text-warning">
                        {currentChatScript.previewState === "stateful"
                          ? "Preview · Isolated draft tables"
                          : "Preview · Read-only"}
                      </StatusChip>
                    </div>
                    <p className="text-[11.5px] text-fg-3">
                      Isolated browser frame · governed Cube reads · no external network
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="gap-1.5 text-fg-2 hover:text-foreground"
                    onClick={() => {
                      setCapabilitiesOpen(true);
                    }}
                  >
                    <ShieldCheckIcon className="size-3.5" />
                    Capabilities
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => {
                      setStage("app");
                      setPublishedVersion(1);
                      setHasDraftV2(false);
                      showToast("Opened Retention CRM as a full-page Dipper app.");
                    }}
                  >
                    Save as app
                  </Button>
                </div>
              </div>

              <div className="min-h-0 flex-1 overflow-hidden">
                <RetentionCrm
                  persona={persona}
                  hasPersistence={currentChatScript.previewState === "stateful"}
                  hasWholesaleKanban={false}
                  isDraftPreview={true}
                  initialTab="directory"
                  notes={notes}
                  assignments={assignments}
                  segments={segments}
                  personalView={personalViews[persona.id]}
                  onSavePersonalView={(pref) => {
                    setPersonalViews((prev) => ({ ...prev, [persona.id]: pref }));
                  }}
                  onAddNote={handleAddNote}
                  onUpdateAssignment={handleUpdateAssignment}
                  onSaveSegment={handleSaveSegment}
                  onRequestAction={setPendingAction}
                  onSdkEvent={pushSdkEvent}
                  compact={true}
                />
              </div>
            </section>
          ) : null}
        </div>
      ) : stage === "apps-catalog" ? (
        /* STAGE 3: Apps Catalog showing Custom Apps alongside Dashboards, Spreadsheets, Driver Trees */
        <main className="min-h-0 flex-1 overflow-y-auto px-6 py-6">
          <div className="mx-auto max-w-5xl space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <h1 className="text-[20px] font-semibold tracking-tight">Apps</h1>
                <p className="mt-0.5 text-[13px] text-fg-3">
                  Dashboards, spreadsheets, driver trees, and custom apps built on Acme&apos;s
                  governed data.
                </p>
              </div>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button type="button" size="sm" className="gap-1.5">
                    <PlusIcon className="size-4" />
                    New app
                    <ChevronDownIcon className="size-3.5 opacity-75" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" sideOffset={6} className={cn(MENU, "w-76")}>
                  <DropdownMenuItem className={cn(MENU_ITEM, "items-start py-2")}>
                    <LayoutGridIcon className="mt-0.5 size-4 shrink-0 text-fg-3" />
                    <span className="flex flex-col gap-0.5">
                      <span className="font-medium text-foreground">Dashboard</span>
                      <span className="text-[12px] text-fg-3">Charts and KPIs on a grid</span>
                    </span>
                  </DropdownMenuItem>
                  <DropdownMenuItem className={cn(MENU_ITEM, "items-start py-2")}>
                    <SheetIcon className="mt-0.5 size-4 shrink-0 text-fg-3" />
                    <span className="flex flex-col gap-0.5">
                      <span className="font-medium text-foreground">Spreadsheet</span>
                      <span className="text-[12px] text-fg-3">
                        Formulas and live warehouse tabs
                      </span>
                    </span>
                  </DropdownMenuItem>
                  <DropdownMenuItem className={cn(MENU_ITEM, "items-start py-2")}>
                    <GitForkIcon className="mt-0.5 size-4 shrink-0 text-fg-3" />
                    <span className="flex flex-col gap-0.5">
                      <span className="font-medium text-foreground">Driver tree</span>
                      <span className="text-[12px] text-fg-3">
                        Break down a metric by its drivers
                      </span>
                    </span>
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    className={cn(MENU_ITEM, "items-start py-2")}
                    onSelect={() => {
                      setChatStep(2);
                      setStage("chat-preview");
                    }}
                  >
                    <AppWindowIcon className="mt-0.5 size-4 shrink-0 text-brand-strong" />
                    <span className="flex flex-col gap-0.5">
                      <span className="flex items-center gap-1.5 font-medium text-foreground">
                        Custom app
                        <StatusChip tone="bg-brand-tint text-brand-strong">New</StatusChip>
                      </span>
                      <span className="text-[12px] text-fg-3">
                        Full-page interactive tool with code, Python, and shared tables
                      </span>
                    </span>
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>

            <div className="overflow-hidden rounded-card border border-border bg-card shadow-card">
              <table className="w-full border-collapse text-left text-[13px]">
                <thead className="border-b border-border text-[11.5px] font-medium text-fg-3">
                  <tr>
                    <th className="py-2.5 pl-5 pr-3 font-medium">App</th>
                    <th className="px-3 py-2.5 font-medium">Type</th>
                    <th className="px-3 py-2.5 font-medium">Owner</th>
                    <th className="py-2.5 pl-3 pr-5 font-medium">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line-faint">
                  <tr
                    onClick={() => {
                      setActiveApp("crm");
                      setStage("app");
                    }}
                    className="cursor-pointer hover:bg-hover"
                  >
                    <td className="py-3 pl-5 pr-3">
                      <div className="flex items-center gap-3">
                        <Tile look={{ icon: "users", color: "teal" }} />
                        <div>
                          <div className="flex items-center gap-2 font-medium text-foreground">
                            <span>Retention CRM</span>
                            {viewingDraft ? <DraftMark /> : null}
                          </div>
                          <p className="text-[12px] text-fg-3">
                            Customer directory, team notes ({notes.length}), assignments, and live
                            segments ({segments.length})
                          </p>
                        </div>
                      </div>
                    </td>
                    <td className="px-3 py-3">
                      <Tag tone="accent">Custom app</Tag>
                    </td>
                    <td className="px-3 py-3 text-fg-2">Maya Chen</td>
                    <td className="py-3 pl-3 pr-5 text-[12px] text-fg-2">
                      v{publishedVersion} · 3 shared tables
                    </td>
                  </tr>
                  <tr
                    onClick={() => {
                      setActiveApp("bfcm");
                      setStage("app");
                    }}
                    className="cursor-pointer hover:bg-hover"
                  >
                    <td className="py-3 pl-5 pr-3">
                      <div className="flex items-center gap-3">
                        <Tile look={{ icon: "percent", color: "honey" }} />
                        <div>
                          <div className="flex items-center gap-2 font-medium text-foreground">
                            <span>BFCM Margin Lab</span>
                          </div>
                          <p className="text-[12px] text-fg-3">
                            Bespoke obsidian/broadsheet elasticity simulator, Python Monte Carlo,
                            and saved scenarios ({bfcmScenarios.length})
                          </p>
                        </div>
                      </div>
                    </td>
                    <td className="px-3 py-3">
                      <Tag tone="accent">Custom app</Tag>
                    </td>
                    <td className="px-3 py-3 text-fg-2">Maya Chen</td>
                    <td className="py-3 pl-3 pr-5 text-[12px] text-fg-2">
                      v1 · custom CSS · 1 shared table
                    </td>
                  </tr>
                  <tr className="hover:bg-hover">
                    <td className="py-3 pl-5 pr-3">
                      <div className="flex items-center gap-3">
                        <Tile look={{ icon: "shopping-cart", color: "sky" }} />
                        <div>
                          <div className="font-medium text-foreground">Weekly sales</div>
                          <p className="text-[12px] text-fg-3">
                            Revenue, orders, AOV, and channel mix
                          </p>
                        </div>
                      </div>
                    </td>
                    <td className="px-3 py-3">
                      <Tag>Dashboard</Tag>
                    </td>
                    <td className="px-3 py-3 text-fg-2">Maya Chen</td>
                    <td className="py-3 pl-3 pr-5 text-[12px] text-fg-3">Published</td>
                  </tr>
                  <tr className="hover:bg-hover">
                    <td className="py-3 pl-5 pr-3">
                      <div className="flex items-center gap-3">
                        <Tile look={{ icon: "percent", color: "sage" }} />
                        <div>
                          <div className="font-medium text-foreground">Promotion plan</div>
                          <p className="text-[12px] text-fg-3">
                            Margin targets and live SKU inventory tabs
                          </p>
                        </div>
                      </div>
                    </td>
                    <td className="px-3 py-3">
                      <Tag>Spreadsheet</Tag>
                    </td>
                    <td className="px-3 py-3 text-fg-2">Priya Subramanian</td>
                    <td className="py-3 pl-3 pr-5 text-[12px] text-fg-3">Published</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </main>
      ) : (
        /* STAGE 2: Full-Page Custom App inside Dipper's App Shell */
        <div className="flex min-h-0 flex-1 overflow-hidden">
          <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
            {/* App Header (hidden in immersive fullscreen) */}
            {!fullscreen ? (
              <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-border bg-background px-5 py-3">
                <div className="flex min-w-0 items-center gap-3">
                  <Tile
                    look={
                      isBfcm ? { icon: "percent", color: "honey" } : { icon: "users", color: "teal" }
                    }
                  />
                  <h1 className="truncate text-[18px] font-semibold tracking-tight">
                    {activeAppTitle}
                  </h1>
                  <Tag>Custom app</Tag>
                  <span className="text-[12px] font-medium tabular-nums text-fg-3">
                    {activeVersionLabel}
                  </span>
                  {viewingDraft ? (
                    <DraftMark title="You are previewing Draft v2. Viewers still see v1." />
                  ) : null}
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {viewingDraft ? (
                    <>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="text-fg-2 hover:text-foreground"
                        onClick={() => {
                          setHasDraftV2(false);
                          showToast("Discarded Draft v2. Published v1 remains live.");
                        }}
                      >
                        Discard
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="text-fg-2 hover:text-foreground"
                        onClick={() => {
                          setReviewOpen(true);
                        }}
                      >
                        Review
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        onClick={() => {
                          setReviewOpen(true);
                        }}
                      >
                        Publish v2
                      </Button>
                    </>
                  ) : !isBfcm && persona.canEditApp && publishedVersion === 1 ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="gap-1.5 text-fg-2 hover:text-foreground"
                      onClick={() => {
                        setChatOpen(true);
                        requestKanbanEditInChat();
                      }}
                    >
                      <SparklesIcon className="size-3.5 text-brand-strong" />
                      Simulate v2 edit
                    </Button>
                  ) : null}

                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="gap-1.5 text-fg-2 hover:text-foreground"
                    onClick={() => {
                      setCapabilitiesOpen(true);
                    }}
                  >
                    <ShieldCheckIcon className="size-3.5" />
                    Data &amp; safety
                  </Button>

                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="gap-1.5 text-fg-2 hover:text-foreground"
                    onClick={() => {
                      setVersionsOpen(true);
                    }}
                  >
                    <HistoryIcon className="size-3.5" />
                    Versions
                  </Button>

                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    aria-label="Enter full screen"
                    title="Immersive full screen"
                    className="text-fg-2 hover:text-foreground"
                    onClick={() => {
                      setFullscreen(true);
                      setChatOpen(false);
                    }}
                  >
                    <Maximize2Icon className="size-4" />
                  </Button>
                </div>
              </div>
            ) : null}

            {/* Isolated full-page custom app canvas */}
            <div className="min-h-0 flex-1 overflow-hidden">
              {isBfcm ? (
                <BfcmScenarioLab
                  persona={persona}
                  scenarios={bfcmScenarios}
                  onSaveScenario={handleSaveBfcmScenario}
                  onRequestAction={setPendingAction}
                  onSdkEvent={pushSdkEvent}
                />
              ) : (
                <RetentionCrm
                  persona={persona}
                  hasPersistence={true}
                  hasWholesaleKanban={activeHasWholesaleKanban}
                  isDraftPreview={viewingDraft}
                  initialTab={initialCrmTab}
                  notes={notes}
                  assignments={assignments}
                  segments={segments}
                  personalView={personalViews[persona.id]}
                  onSavePersonalView={(pref) => {
                    setPersonalViews((prev) => ({ ...prev, [persona.id]: pref }));
                  }}
                  onAddNote={handleAddNote}
                  onUpdateAssignment={handleUpdateAssignment}
                  onSaveSegment={handleSaveSegment}
                  onRequestAction={setPendingAction}
                  onSdkEvent={pushSdkEvent}
                />
              )}
            </div>

            {/* Optional SDK & Sandbox Bridge Inspector */}
            {!fullscreen && bridgeOpen ? (
              <div className="border-t border-border bg-card px-5 py-2.5">
                <div className="flex items-center justify-between text-[11.5px]">
                  <span className="flex items-center gap-2 font-medium text-foreground">
                    <TerminalIcon className="size-3.5 text-fg-3" />
                    Host ↔ App SDK bridge log (validated messages only · outbound fetch blocked)
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setBridgeOpen(false);
                    }}
                    className="text-fg-3 hover:text-foreground"
                  >
                    Hide
                  </button>
                </div>
                <div className="mt-1.5 flex flex-wrap gap-1.5 font-mono text-[11px] text-fg-2">
                  {sdkLog.slice(0, 4).map((entry) => (
                    <span
                      key={entry.id}
                      className="rounded-chip bg-sunken px-2 py-0.5 text-foreground"
                    >
                      {entry.text}
                    </span>
                  ))}
                </div>
              </div>
            ) : null}
          </div>

          {/* Ask Chat Side Panel when open alongside the full-page app */}
          {!fullscreen && chatOpen ? (
            <aside
              aria-label="Ask Dipper"
              className="flex w-96 shrink-0 flex-col border-l border-border bg-card shadow-panel"
            >
              <div className="flex items-center justify-between border-b border-border px-4 py-3">
                <div className="flex items-center gap-2">
                  <Bird size={20} />
                  <div>
                    <p className="text-[13px] font-semibold">Ask Dipper</p>
                    <p className="text-[11px] text-fg-3">Connected to {activeAppTitle} tables &amp; code</p>
                  </div>
                </div>
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  aria-label="Close chat"
                  onClick={() => {
                    setChatOpen(false);
                  }}
                >
                  <XIcon className="size-4" />
                </Button>
              </div>

              <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-4">
                {dockMessages.map((msg) => (
                  <div
                    key={msg.id}
                    className={cn("flex flex-col gap-1", msg.role === "user" && "items-end")}
                  >
                    {msg.note !== undefined ? (
                      <span className="text-[11px] text-fg-3">{msg.note}</span>
                    ) : null}
                    <div
                      className={cn(
                        "max-w-[92%] rounded-card px-3 py-2 text-[12.5px] leading-relaxed",
                        msg.role === "user"
                          ? "bg-bubble text-foreground"
                          : "bg-sunken text-foreground",
                      )}
                    >
                      {msg.text}
                    </div>
                  </div>
                ))}

                {/* Quick test prompts matching docs/custom-apps.md */}
                <div className="space-y-1.5 pt-2">
                  <p className="text-[11px] font-medium text-fg-3">Try asking Dipper</p>
                  <button
                    type="button"
                    onClick={runSarahQueryInChat}
                    className="w-full rounded-control border border-border bg-background px-3 py-2 text-left text-[12px] text-foreground hover:bg-hover"
                  >
                    “Find Sarah&apos;s assigned customers with over £500 LTV and no order in 90 days”
                  </button>
                  <button
                    type="button"
                    onClick={requestKanbanEditInChat}
                    className="w-full rounded-control border border-border bg-background px-3 py-2 text-left text-[12px] text-foreground hover:bg-hover"
                  >
                    “Add a wholesale kanban board and an ‘Awaiting samples’ stage”
                  </button>
                </div>
              </div>

              <div className="border-t border-border p-3">
                <div className="flex items-center gap-2">
                  <Input
                    value={dockInput}
                    onChange={(e) => {
                      setDockInput(e.target.value);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        handleDockSend();
                      }
                    }}
                    placeholder="Ask about CRM data or edit this app…"
                    className="h-8 text-[12.5px]"
                  />
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    aria-label="Send"
                    onClick={handleDockSend}
                  >
                    <SendIcon className="size-4" />
                  </Button>
                </div>
              </div>
            </aside>
          ) : null}
        </div>
      )}

      {/* Immersive Fullscreen Floating Exit Pill */}
      {fullscreen ? (
        <div className="fixed right-4 bottom-4 z-30 flex items-center gap-2 rounded-full border border-border bg-card px-3 py-1.5 text-[12.5px] shadow-pop">
          <Tile
            look={isBfcm ? { icon: "percent", color: "honey" } : { icon: "users", color: "teal" }}
          />
          <span className="font-medium text-foreground">{activeAppTitle}</span>
          <span className="text-fg-3">·</span>
          <button
            type="button"
            onClick={() => {
              setFullscreen(false);
            }}
            className="inline-flex items-center gap-1 font-medium text-brand-strong hover:underline"
          >
            <Minimize2Icon className="size-3.5" />
            Exit full screen
          </button>
        </div>
      ) : null}

      {/* Prototype walkthrough bar (bottom strip — Storybook exploration control) */}
      {!fullscreen ? (
        <footer className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-border bg-sunken px-4 py-1.5 text-[11.5px] text-fg-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold text-foreground">Prototype:</span>
            <button
              type="button"
              onClick={() => {
                setStage("chat-preview");
              }}
              className={cn(
                "rounded-chip px-2 py-0.5 font-medium",
                stage === "chat-preview" ? "bg-card text-foreground shadow-card" : "hover:bg-hover",
              )}
            >
              1. Chat preview
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveApp("crm");
                setStage("app");
              }}
              className={cn(
                "rounded-chip px-2 py-0.5 font-medium",
                stage === "app" && !isBfcm ? "bg-card text-foreground shadow-card" : "hover:bg-hover",
              )}
            >
              2a. Retention CRM
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveApp("bfcm");
                setStage("app");
              }}
              className={cn(
                "rounded-chip px-2 py-0.5 font-medium",
                stage === "app" && isBfcm ? "bg-card text-foreground shadow-card" : "hover:bg-hover",
              )}
            >
              2b. BFCM Lab (custom CSS)
            </button>
            <button
              type="button"
              onClick={() => {
                setStage("apps-catalog");
              }}
              className={cn(
                "rounded-chip px-2 py-0.5 font-medium",
                stage === "apps-catalog" ? "bg-card text-foreground shadow-card" : "hover:bg-hover",
              )}
            >
              3. Apps catalog
            </button>
            <span className="text-fg-3">·</span>
            <span>{activeStepSummary}</span>
          </div>

          <div className="flex items-center gap-3">
            <span className="tabular-nums text-fg-3">
              {isBfcm
                ? `Records: ${String(bfcmScenarios.length)} saved scenarios`
                : `Records: ${String(notes.length)} notes · 12 assignments · ${String(segments.length)} segments`}
            </span>
            {stage === "app" ? (
              <button
                type="button"
                onClick={() => {
                  setBridgeOpen((prev) => !prev);
                }}
                className="inline-flex items-center gap-1 font-medium text-fg-2 hover:text-foreground"
              >
                <TerminalIcon className="size-3" />
                {bridgeOpen ? "Hide SDK log" : "SDK log"}
              </button>
            ) : null}
          </div>
        </footer>
      ) : null}

      {/* Toast notification */}
      {toast !== null ? (
        <div
          role="status"
          className="fixed bottom-12 left-1/2 z-40 -translate-x-1/2 rounded-control border border-border bg-popover px-4 py-2 text-[13px] font-medium text-foreground shadow-pop"
        >
          {toast}
        </div>
      ) : null}

      {/* HOST DIALOG 1: Review & Publish Draft v2 */}
      <Dialog open={reviewOpen} onOpenChange={setReviewOpen}>
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle>Review &amp; publish Retention CRM v2</DialogTitle>
            <DialogDescription>
              Publishing updates the code for everyone with access. Existing team notes,
              assignments, and saved segments remain untouched.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 text-[13px]">
            {/* Automated pre-publish checks */}
            <section className="rounded-control bg-sunken p-3">
              <h3 className="text-[12px] font-semibold text-fg-2">Automated checks</h3>
              <ul className="mt-2 grid grid-cols-2 gap-1.5 text-[12.5px]">
                {[
                  "TypeScript & pinned imports",
                  "Isolated browser render",
                  "Additive table migration",
                  "Outbound network blocked",
                ].map((check) => (
                  <li key={check} className="flex items-center gap-1.5 text-foreground">
                    <CheckCircle2Icon className="size-3.5 shrink-0 text-good" />
                    <span>{check}</span>
                  </li>
                ))}
              </ul>
            </section>

            {/* Files & migration */}
            <section className="space-y-1.5">
              <h3 className="text-[12px] font-semibold text-fg-2">Changes in this revision</h3>
              <ul className="divide-y divide-line-faint rounded-control border border-border">
                <li className="flex items-center justify-between px-3 py-2">
                  <span className="font-mono text-[12px]">src/WholesaleBoard.tsx</span>
                  <StatusChip tone="bg-good-bg text-good">Added</StatusChip>
                </li>
                <li className="flex items-center justify-between px-3 py-2">
                  <span className="font-mono text-[12px]">src/App.tsx</span>
                  <StatusChip tone="bg-info-bg text-info">Modified</StatusChip>
                </li>
                <li className="flex items-center justify-between px-3 py-2">
                  <span className="font-mono text-[12px]">tables/assignments.yaml</span>
                  <StatusChip tone="bg-warning-bg text-warning">
                    + stage: awaiting_samples (additive)
                  </StatusChip>
                </li>
              </ul>
            </section>

            {/* Capabilities diff */}
            <section className="rounded-control border border-border p-3">
              <div className="flex items-center justify-between">
                <h3 className="text-[12px] font-semibold text-fg-2">Capability &amp; permission diff</h3>
                <StatusChip tone="bg-good-bg text-good">No new data access</StatusChip>
              </div>
              <p className="mt-1 text-[12px] text-fg-3">
                Reads the same 3 governed datasets, writes the same 3 app tables, and requests no
                new Dipper commands. Viewer region &amp; PII rules continue to apply on every query.
              </p>
            </section>
          </div>

          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                setReviewOpen(false);
              }}
            >
              Cancel
            </Button>
            <Button type="button" onClick={handlePublishDraftV2}>
              Publish v2
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* HOST DIALOG 2: Version History & Safe Code Rollback */}
      <Dialog open={versionsOpen} onOpenChange={setVersionsOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Version history · {activeAppTitle}</DialogTitle>
            <DialogDescription>
              {isBfcm
                ? `Code rollback never rolls back team records. All ${String(bfcmScenarios.length)} saved scenarios survive interface changes.`
                : `Code rollback never rolls back team records. All ${String(notes.length)} notes, 12 assignments, and ${String(segments.length)} saved segments survive interface changes.`}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-2.5 text-[13px]">
            {isBfcm ? (
              <div className="rounded-control border border-border-strong bg-selected p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold">v1</span>
                    <StatusChip tone="bg-good-bg text-good">Live</StatusChip>
                  </div>
                  <span className="text-[11.5px] text-fg-3">
                    Maya Chen · Dec 18, 2026 · 11:20 AM
                  </span>
                </div>
                <p className="mt-1.5 text-[12.5px] text-foreground">
                  Initial BFCM Margin Lab: bespoke obsidian/broadsheet elasticity simulator,
                  NumPy Monte Carlo runner, SKU stockout radar, and shared scenarios table.
                </p>
                <p className="mt-1 text-[11.5px] text-fg-3">
                  Created 1 app table (bfcm_scenarios). Uses custom inline styling (no Dipper tokens).
                </p>
              </div>
            ) : (
              VERSION_HISTORY.toReversed().map((ver) => {
                const isLive = publishedVersion === ver.version;
                const isUnavailableYet = ver.version === 2 && publishedVersion === 1 && !hasDraftV2;
                return (
                  <div
                    key={ver.version}
                    className={cn(
                      "rounded-control border p-3.5",
                      isLive ? "border-border-strong bg-selected" : "border-border bg-card",
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold">{ver.label}</span>
                        {isLive ? (
                          <StatusChip tone="bg-good-bg text-good">Live</StatusChip>
                        ) : ver.version === 2 && hasDraftV2 ? (
                          <StatusChip tone="bg-warning-bg text-warning">Draft</StatusChip>
                        ) : isUnavailableYet ? (
                          <StatusChip tone="bg-neutral-bg text-neutral">Not published yet</StatusChip>
                        ) : null}
                      </div>
                      <span className="text-[11.5px] text-fg-3">
                        {ver.author} · {ver.timestamp}
                      </span>
                    </div>
                    <p className="mt-1.5 text-[12.5px] text-foreground">{ver.summary}</p>
                    <p className="mt-1 text-[11.5px] text-fg-3">{ver.migrationNote}</p>

                    {ver.version === 1 && publishedVersion === 2 && persona.canEditApp ? (
                      <div className="mt-3 flex items-center justify-between border-t border-line-faint pt-2.5">
                        <span className="text-[11.5px] text-fg-2">
                          Hides Wholesale board · keeps all {notes.length} notes &amp; assignments
                        </span>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="gap-1.5"
                          onClick={handleRevertToV1}
                        >
                          <RotateCcwIcon className="size-3.5" />
                          Revert code to v1
                        </Button>
                      </div>
                    ) : null}
                  </div>
                );
              })
            )}
          </div>

          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                setVersionsOpen(false);
              }}
            >
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* HOST DIALOG 3: Data, Tables & Sandbox Capabilities */}
      <Dialog open={capabilitiesOpen} onOpenChange={setCapabilitiesOpen}>
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle>Data &amp; capabilities · {activeAppTitle}</DialogTitle>
            <DialogDescription>
              Declared in <span className="font-mono">apps/{activeAppSlug}/app.yaml</span> and
              enforced by Dipper on every request for {persona.name} ({persona.scopeLabel}).
            </DialogDescription>
          </DialogHeader>

          <div className="max-h-[60vh] space-y-4 overflow-y-auto pr-1 text-[12.5px]">
            <section className="space-y-1.5">
              <h3 className="flex items-center gap-1.5 font-semibold text-foreground">
                <DatabaseIcon className="size-3.5 text-fg-3" />
                Governed datasets read (Cube · read-only)
              </h3>
              <ul className="divide-y divide-line-faint rounded-control border border-border">
                {activeCapabilities.datasetsRead.map((ds) => (
                  <li key={ds.name} className="flex items-center justify-between gap-3 px-3 py-2">
                    <span className="font-mono text-[12px] text-foreground">{ds.name}</span>
                    <span className="text-right text-[11.5px] text-fg-3">{ds.note}</span>
                  </li>
                ))}
              </ul>
            </section>

            <section className="space-y-1.5">
              <h3 className="flex items-center gap-1.5 font-semibold text-foreground">
                <UsersIcon className="size-3.5 text-fg-3" />
                Shared operational app tables (Dipper-managed)
              </h3>
              <ul className="divide-y divide-line-faint rounded-control border border-border">
                {activeCapabilities.tables.map((tbl) => (
                  <li key={tbl.name} className="flex items-center justify-between gap-3 px-3 py-2">
                    <div>
                      <span className="font-mono text-[12px] text-foreground">{tbl.name}</span>
                      {tbl.addedInV2 !== undefined && activeHasWholesaleKanban ? (
                        <span className="ml-2 text-[11px] text-warning">{tbl.addedInV2}</span>
                      ) : null}
                    </div>
                    <span className="text-[11.5px] text-fg-3">
                      {tbl.mode} · {tbl.key}
                    </span>
                  </li>
                ))}
              </ul>
            </section>

            <section className="space-y-1.5">
              <h3 className="flex items-center gap-1.5 font-semibold text-foreground">
                <CpuIcon className="size-3.5 text-fg-3" />
                On-demand Python functions &amp; permitted actions
              </h3>
              <ul className="divide-y divide-line-faint rounded-control border border-border">
                {activeCapabilities.pythonFunctions.map((fn) => (
                  <li key={fn.name} className="px-3 py-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[12px] text-foreground">{fn.name}</span>
                      <span className="text-[11px] text-fg-3">{fn.runtime}</span>
                    </div>
                    <p className="mt-0.5 text-[11.5px] text-fg-3">{fn.note}</p>
                  </li>
                ))}
                {activeCapabilities.permittedActions.map((act) => (
                  <li key={act.command} className="px-3 py-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[12px] text-foreground">{act.command}</span>
                      <StatusChip tone="bg-info-bg text-info">{act.approval}</StatusChip>
                    </div>
                    <p className="mt-0.5 text-[11.5px] text-fg-3">{act.note}</p>
                  </li>
                ))}
              </ul>
            </section>

            <section className="flex items-center justify-between rounded-control bg-sunken px-3 py-2.5">
              <span className="flex items-center gap-2 font-medium text-foreground">
                <LockIcon className="size-3.5 text-good" />
                External network &amp; reverse ETL
              </span>
              <span className="text-[12px] text-fg-2">
                Blocked in v1 · no external credentials exposed
              </span>
            </section>
          </div>

          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                setCapabilitiesOpen(false);
              }}
            >
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* HOST DIALOG 4: Trusted Host Action Confirmation (never inside the app iframe) */}
      <Dialog
        open={pendingAction !== null}
        onOpenChange={(open) => {
          if (!open) {
            setPendingAction(null);
          }
        }}
      >
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <div className="mb-1 flex items-center gap-2">
              <StatusChip tone="bg-info-bg text-info">
                <span className="inline-flex items-center gap-1">
                  <ShieldCheckIcon className="size-3" />
                  Dipper host confirmation
                </span>
              </StatusChip>
              <span className="text-[11.5px] text-fg-3">Requested by {activeAppTitle}</span>
            </div>
            <DialogTitle>{pendingAction?.title ?? "Confirm Dipper action"}</DialogTitle>
            <DialogDescription>{pendingAction?.summary}</DialogDescription>
          </DialogHeader>

          {pendingAction !== null ? (
            <div className="space-y-3 text-[12.5px]">
              <div className="rounded-control bg-sunken p-3">
                <div className="flex items-center justify-between">
                  <span className="text-[11.5px] font-medium text-fg-3">Command</span>
                  <span className="inline-flex items-center gap-1 font-mono text-[12px] font-medium text-foreground">
                    <Code2Icon className="size-3.5 text-fg-3" />
                    {pendingAction.command}
                  </span>
                </div>
                <dl className="mt-2.5 space-y-1 border-t border-border pt-2">
                  {Object.entries(pendingAction.payload).map(([k, v]) => (
                    <div key={k} className="flex items-center justify-between gap-4">
                      <dt className="font-mono text-[11.5px] text-fg-3">{k}</dt>
                      <dd className="truncate font-mono text-[11.5px] text-foreground">
                        {String(v)}
                      </dd>
                    </div>
                  ))}
                </dl>
              </div>

              <p className="text-[12px] text-fg-2">{pendingAction.consequence}</p>

              {!persona.canApproveActions ? (
                <div className="rounded-control bg-warning-bg px-3 py-2.5 text-[12px] text-warning">
                  <strong>Blocked for {persona.name} (Viewer):</strong> Only editors or developers
                  can approve <span className="font-mono">{pendingAction.command}</span>. Switch to
                  Maya or Sarah to approve.
                </div>
              ) : null}
            </div>
          ) : null}

          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                setPendingAction(null);
              }}
            >
              Cancel
            </Button>
            <Button
              type="button"
              disabled={!persona.canApproveActions}
              onClick={() => {
                if (pendingAction !== null) {
                  pushSdkEvent(
                    `host.approved("${pendingAction.command}") as ${persona.email}`,
                  );
                  showToast(`Confirmed & ran ${pendingAction.command} as ${persona.name}.`);
                  setPendingAction(null);
                }
              }}
            >
              Confirm &amp; run
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Subtle back link when coming from catalog */}
      {!fullscreen && stage === "app" ? (
        <span className="sr-only">
          <ArrowLeftIcon />
        </span>
      ) : null}
    </div>
  );
}
