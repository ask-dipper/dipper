// Playbook-first inspector panel and narrow-viewport (< lg) Radix Dialog sheet for a skill.
import type { SkillDetail, SkillSummary } from "@dipper/core/browser";
import { CopyIcon, PlayIcon, UploadIcon, XIcon } from "lucide-react";
import { Dialog as DialogPrimitive } from "radix-ui";
import { useId, useState, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { cn } from "../../../vendor/shadcn/utils.ts";
import { CARD } from "../../components/card-style.ts";
import { ConfirmRemove } from "../../components/confirm-remove.tsx";
import { MarkdownText } from "../../components/markdown.tsx";
import { Segmented } from "../../components/segmented.tsx";
import { StatusChip } from "../../components/status-chip.tsx";
import { Switch } from "../../components/switch.tsx";
import { Tag } from "../../components/tag.tsx";
import type { Load } from "../../data/load.ts";
import { TileError } from "../../states/tile-states.tsx";
import { KindBadge, SkillIconTile } from "./skill-rows.tsx";
import { audienceTags, OUTPUT_TYPE_LABELS, skillTitle } from "./skills-model.ts";

export interface SkillDetailPanelProps {
  readonly skill: SkillSummary;
  readonly detailLoad: Load<SkillDetail>;
  readonly managesWorkspace: boolean;
  readonly canAsk: boolean;
  readonly busy?: boolean;
  readonly sticky?: boolean;
  readonly className?: string;
  readonly onRun: (skill: SkillSummary) => void;
  readonly onToggleOff: (skill: SkillSummary) => Promise<void>;
  readonly onCopy: (detail: SkillDetail) => Promise<void>;
  readonly onPublish: (detail: SkillDetail) => Promise<void>;
  readonly onRemove: (skill: SkillSummary) => Promise<void>;
  readonly onClose?: (() => void) | undefined;
}

function availabilityHintOf(skill: SkillSummary): string {
  const isPersonal = skill.kind === "personal";
  if (skill.off === true) {
    return isPersonal
      ? "Hidden from your chat and / menu"
      : "Hidden from chat and / menu for everyone";
  }
  return isPersonal ? "Shown in your chat & / menu" : "Shown in chat & / menu for everyone";
}

function PublishConfirm({
  skillName,
  busy,
  onConfirm,
  onCancel,
}: {
  readonly skillName: string;
  readonly busy: boolean;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
}): ReactNode {
  return (
    <div className="flex flex-col gap-2 rounded-control bg-sunken p-3 text-label">
      <p className="text-pretty text-fg-2">
        Publish <code className="font-mono text-caption text-foreground">/{skillName}</code> to
        Workspace skills? Everyone in the workspace will be able to run it, and it will be saved to{" "}
        <code className="font-mono text-caption text-foreground">skills/{skillName}/SKILL.md</code>.
      </p>
      <div className="flex items-center gap-2">
        <Button type="button" variant="outline" size="sm" disabled={busy} onClick={onConfirm}>
          Yes, publish
        </Button>
        <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

function InstructionsSkeleton(): ReactNode {
  return (
    <div className="flex flex-col gap-2 border-t pt-4">
      <h3 className="text-label font-semibold text-foreground">What it does</h3>
      <div className="flex flex-col gap-2" aria-busy="true">
        <div className="h-3.5 w-4/5 animate-pulse rounded-mark bg-sunken motion-reduce:animate-none" />
        <div className="h-3.5 w-3/5 animate-pulse rounded-mark bg-sunken motion-reduce:animate-none" />
        <div className="h-3.5 w-2/3 animate-pulse rounded-mark bg-sunken motion-reduce:animate-none" />
      </div>
    </div>
  );
}

function InstructionsBody({
  detail,
  bodyTab,
  onTab,
}: {
  readonly detail: SkillDetail;
  readonly bodyTab: "steps" | "source";
  readonly onTab: (next: "steps" | "source") => void;
}): ReactNode {
  const sourceText = detail.saved?.text ?? detail.instructions;
  return (
    <div className="flex flex-col gap-2.5 border-t pt-4">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-label font-semibold text-foreground">What it does</h3>
        <Segmented
          look="range"
          label="Instruction view"
          value={bodyTab}
          onChange={onTab}
          choices={[
            { value: "steps", label: "Steps" },
            { value: "source", label: "Source" },
          ]}
        />
      </div>
      {bodyTab === "steps" ? (
        <div className="text-label text-pretty text-fg-2">
          <MarkdownText
            text={detail.instructions}
            whole
            className="text-label leading-5 text-pretty"
          />
        </div>
      ) : (
        <div className="flex flex-col gap-1.5">
          <span className="wrap-anywhere font-mono text-caption text-fg-3">{detail.file}</span>
          <pre className="max-h-72 overflow-auto rounded-md bg-sunken p-3 font-mono text-caption leading-5 text-fg-2">
            {sourceText}
          </pre>
        </div>
      )}
    </div>
  );
}

function SkillInstructions({
  detailLoad,
  bodyTab,
  onTab,
}: {
  readonly detailLoad: Load<SkillDetail>;
  readonly bodyTab: "steps" | "source";
  readonly onTab: (next: "steps" | "source") => void;
}): ReactNode {
  if (detailLoad.state === "loading") {
    return <InstructionsSkeleton />;
  }
  if (detailLoad.state === "failed") {
    return (
      <div className="border-t pt-4">
        <TileError
          heading="Couldn’t load this skill’s steps."
          message={detailLoad.message}
          onRetry={detailLoad.retry}
        />
      </div>
    );
  }
  return <InstructionsBody detail={detailLoad.value} bodyTab={bodyTab} onTab={onTab} />;
}

function SkillInputsSection({ inputs }: { readonly inputs: SkillSummary["inputs"] }): ReactNode {
  if (inputs === undefined || inputs.length === 0) {
    return null;
  }
  const hasRequired = inputs.some((input) => input.required);
  return (
    <div className="flex flex-col gap-2 border-t pt-4">
      <div className="flex flex-col gap-0.5">
        <h3 className="text-label font-semibold text-foreground">Inputs</h3>
        {hasRequired ? (
          <p className="text-caption text-fg-3">
            Dipper will ask for these in chat when you run this skill.
          </p>
        ) : null}
      </div>
      <ul className="flex flex-col gap-2">
        {inputs.map((input) => (
          <li key={input.name} className="flex flex-col gap-0.5 text-label">
            <div className="flex items-center gap-2">
              <code className="font-mono text-caption font-medium text-foreground">
                {input.name}
              </code>
              <Tag tone={input.required ? "accent" : "plain"}>
                {input.required ? "Required" : "Optional"}
              </Tag>
            </div>
            <span className="text-caption text-pretty text-fg-2">{input.prompt}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function SkillOutputSection({ output }: { readonly output: SkillSummary["output"] }): ReactNode {
  if (output === undefined || output.length === 0) {
    return null;
  }
  return (
    <div className="flex flex-col gap-2 border-t pt-4">
      <h3 className="text-label font-semibold text-foreground">Output table</h3>
      <ul className="flex flex-col gap-1.5">
        {output.map((col) => (
          <li key={col.name} className="flex items-baseline justify-between gap-3 text-caption">
            <div className="min-w-0">
              <code className="font-mono font-medium text-foreground">{col.name}</code>
              <span className="ml-2 text-fg-2">{col.about}</span>
            </div>
            <span className="shrink-0 text-badge font-medium text-fg-3">
              {OUTPUT_TYPE_LABELS[col.type] ?? col.type}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function AvailabilityRow({
  skill,
  busy,
  onToggleOff,
}: {
  readonly skill: SkillSummary;
  readonly busy: boolean;
  readonly onToggleOff: (skill: SkillSummary) => Promise<void>;
}): ReactNode {
  const descId = useId();
  return (
    <>
      <dt className="self-center text-fg-3">Available</dt>
      <dd>
        <label className="flex cursor-pointer items-center gap-2.5">
          <Switch
            aria-label={`Available: ${skillTitle(skill)}`}
            aria-describedby={descId}
            checked={skill.off !== true}
            disabled={busy}
            onCheckedChange={() => {
              void onToggleOff(skill);
            }}
          />
          <span id={descId} className="text-caption text-fg-2">
            {availabilityHintOf(skill)}
          </span>
        </label>
      </dd>
    </>
  );
}

function canChangeSkill(skill: SkillSummary, detail: SkillDetail | undefined): boolean {
  return detail?.saved?.canChange ?? skill.canChange === true;
}

function audienceOf(skill: SkillSummary, detail: SkillDetail | undefined): string {
  return detail?.saved?.audience ?? skill.audience ?? "Everyone in this workspace";
}

function SkillMetadataSection({
  skill,
  detail,
  busy,
  onToggleOff,
}: {
  readonly skill: SkillSummary;
  readonly detail: SkillDetail | undefined;
  readonly busy: boolean;
  readonly onToggleOff: (skill: SkillSummary) => Promise<void>;
}): ReactNode {
  const audience = audienceOf(skill, detail);
  const tags = audienceTags(audience);
  const author = detail?.saved?.author;

  return (
    <dl className="grid grid-cols-[96px_minmax(0,1fr)] gap-x-4 gap-y-2.5 border-t pt-4 text-label">
      <dt className="text-fg-3">Who can run</dt>
      <dd className="flex flex-wrap items-center gap-1.5 text-foreground">
        {tags === undefined ? (
          <span>{audience}</span>
        ) : (
          tags.map((group) => <Tag key={group}>{group}</Tag>)
        )}
      </dd>
      {author === undefined ? null : (
        <>
          <dt className="text-fg-3">Kept by</dt>
          <dd className="text-fg-2">{author}</dd>
        </>
      )}
      {canChangeSkill(skill, detail) ? (
        <AvailabilityRow skill={skill} busy={busy} onToggleOff={onToggleOff} />
      ) : null}
    </dl>
  );
}

interface ActionBarProps {
  readonly skill: SkillSummary;
  readonly detail: SkillDetail | undefined;
  readonly managesWorkspace: boolean;
  readonly canAsk: boolean;
  readonly busy: boolean;
  readonly onRun: (skill: SkillSummary) => void;
  readonly onCopy: (detail: SkillDetail) => Promise<void>;
  readonly onPublish: (detail: SkillDetail) => Promise<void>;
  readonly onRemove: (skill: SkillSummary) => Promise<void>;
}

function actionFlags(
  skill: SkillSummary,
  detail: SkillDetail | undefined,
  managesWorkspace: boolean,
  confirmingPublish: boolean,
) {
  const canChange = canChangeSkill(skill, detail);
  const ownPersonal = skill.kind === "personal" && canChange;
  return {
    showCopy: detail !== undefined && !ownPersonal,
    showPublish: detail !== undefined && ownPersonal && managesWorkspace && !confirmingPublish,
    canDelete: canChange && skill.kind !== "built-in",
  };
}

function SecondaryActions({
  skill,
  detail,
  managesWorkspace,
  busy,
  confirmingPublish,
  onAskPublish,
  onCopy,
  onRemove,
}: Omit<ActionBarProps, "canAsk" | "onRun" | "onPublish"> & {
  readonly confirmingPublish: boolean;
  readonly onAskPublish: () => void;
}): ReactNode {
  const { showCopy, showPublish, canDelete } = actionFlags(
    skill,
    detail,
    managesWorkspace,
    confirmingPublish,
  );

  return (
    <>
      {showCopy && detail !== undefined ? (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={busy}
          onClick={() => {
            void onCopy(detail);
          }}
        >
          <CopyIcon className="size-3.5" aria-hidden="true" />
          Copy to personal
        </Button>
      ) : null}
      {showPublish ? (
        <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={onAskPublish}>
          <UploadIcon className="size-3.5" aria-hidden="true" />
          Publish to workspace
        </Button>
      ) : null}
      {canDelete ? (
        <ConfirmRemove
          name={skillTitle(skill)}
          variant="ghost"
          onConfirm={async () => {
            await onRemove(skill);
          }}
        />
      ) : null}
    </>
  );
}

function SkillActionBar(props: ActionBarProps): ReactNode {
  const { skill, detail, canAsk, busy, onRun, onPublish } = props;
  const [confirmingPublish, setConfirmingPublish] = useState(false);

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        {canAsk ? (
          <Button
            type="button"
            size="sm"
            disabled={skill.off === true}
            onClick={() => {
              onRun(skill);
            }}
          >
            <PlayIcon className="size-3.5" aria-hidden="true" />
            Run in chat
          </Button>
        ) : null}
        <SecondaryActions
          {...props}
          confirmingPublish={confirmingPublish}
          onAskPublish={() => {
            setConfirmingPublish(true);
          }}
        />
      </div>
      {confirmingPublish && detail !== undefined ? (
        <PublishConfirm
          skillName={skill.name}
          busy={busy}
          onConfirm={() => {
            setConfirmingPublish(false);
            void onPublish(detail);
          }}
          onCancel={() => {
            setConfirmingPublish(false);
          }}
        />
      ) : null}
      {skill.off === true && canAsk ? (
        <p className="text-caption text-fg-3">Turn this skill back on below to run it in chat.</p>
      ) : null}
    </div>
  );
}

function DetailHeader({
  skill,
  headingId,
  onClose,
}: {
  readonly skill: SkillSummary;
  readonly headingId: string;
  readonly onClose?: (() => void) | undefined;
}): ReactNode {
  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <SkillIconTile skill={skill} large />
          <div className="flex min-w-0 flex-col gap-0.5">
            <div className="flex flex-wrap items-center gap-2">
              <h2
                id={headingId}
                className="text-headline font-semibold tracking-tight text-foreground"
              >
                {skillTitle(skill)}
              </h2>
              {skill.off === true ? (
                <StatusChip tone="bg-neutral-bg text-neutral">Switched off</StatusChip>
              ) : null}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <code className="font-mono text-caption text-fg-3">/{skill.name}</code>
              <KindBadge skill={skill} />
              {skill.builds === true ? <Tag>Builder</Tag> : null}
            </div>
          </div>
        </div>
        {onClose === undefined ? null : (
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label="Close details"
            onClick={onClose}
          >
            <XIcon className="size-4" />
          </Button>
        )}
      </div>
      <p className="text-body text-pretty text-fg-2">{skill.description}</p>
    </div>
  );
}

export function SkillDetailPanel({
  skill,
  detailLoad,
  managesWorkspace,
  canAsk,
  busy = false,
  sticky = true,
  className,
  onRun,
  onToggleOff,
  onCopy,
  onPublish,
  onRemove,
  onClose,
}: SkillDetailPanelProps): ReactNode {
  const headingId = useId();
  const [bodyTab, setBodyTab] = useState<"steps" | "source">("steps");
  const detail = detailLoad.state === "loaded" ? detailLoad.value : undefined;

  return (
    <section
      aria-labelledby={headingId}
      className={cn(
        CARD,
        "flex flex-col gap-4 p-5",
        sticky ? "lg:sticky lg:top-6 lg:max-h-[calc(100vh-3rem)] lg:overflow-y-auto" : "",
        className,
      )}
    >
      <DetailHeader skill={skill} headingId={headingId} onClose={onClose} />
      <SkillActionBar
        skill={skill}
        detail={detail}
        managesWorkspace={managesWorkspace}
        canAsk={canAsk}
        busy={busy}
        onRun={onRun}
        onCopy={onCopy}
        onPublish={onPublish}
        onRemove={onRemove}
      />
      <SkillInstructions detailLoad={detailLoad} bodyTab={bodyTab} onTab={setBodyTab} />
      <SkillInputsSection inputs={skill.inputs} />
      <SkillOutputSection output={skill.output} />
      <SkillMetadataSection skill={skill} detail={detail} busy={busy} onToggleOff={onToggleOff} />
    </section>
  );
}

/** Narrow-viewport (< lg) accessible slide-over dialog using Radix Dialog for focus trap & return. */
export function NarrowInspectorSheet({
  open,
  title,
  onOpenChange,
  children,
}: {
  readonly open: boolean;
  readonly title: string;
  readonly onOpenChange: (open: boolean) => void;
  readonly children: ReactNode;
}): ReactNode {
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-40 bg-scrim lg:hidden" />
        <DialogPrimitive.Content
          aria-describedby={undefined}
          className="fixed inset-y-0 right-0 z-50 flex h-full w-full max-w-[440px] flex-col overflow-y-auto bg-background p-4 shadow-panel outline-none lg:hidden"
        >
          <DialogPrimitive.Title className="sr-only">{title}</DialogPrimitive.Title>
          {children}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
