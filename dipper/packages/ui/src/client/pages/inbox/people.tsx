import type { ReactNode } from "react";
import { listed, type InboxItem } from "@dipper/core/browser";
import { useState } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "../../../vendor/shadcn/dialog.tsx";
import { Audience, shortList } from "./audience.tsx";
import { People } from "./person-picker.tsx";
import { hasCode } from "../../data/load.ts";
import { useAction } from "../../data/action.ts";
import { Problem } from "../../states/problem.tsx";
import type { Reader } from "./model.ts";

function deliveryText(to: string[], outside: string[]) {
  if (outside.length) {
    if (to.length) {
      return `You’ll confirm adding ${shortList(outside)} to the people above.`;
    }
    return `You’ll confirm before sending to ${shortList(outside)}.`;
  }
  return to.length ? null : "Only you will receive this note.";
}

export function DeliveryHint({
  to,
  outside,
}: {
  readonly to: string[];
  readonly outside: string[];
}): ReactNode {
  const hint = deliveryText(to, outside);
  return hint !== null ? (
    <p aria-live="polite" className="text-[13px] wrap-anywhere text-fg-2">
      {hint}
    </p>
  ) : null;
}

export function ReviewRecipients({
  joined,
  missing,
  accept,
}: {
  readonly joined: string[];
  readonly missing: boolean;
  readonly accept: () => void;
}): ReactNode {
  return (
    <>
      {joined.length ? (
        <div role="status" className="flex flex-wrap items-center gap-2 text-[13px] wrap-anywhere">
          {shortList(joined)} joined while you were writing. They’ll also see your reply.
          <Button size="xs" variant="outline" onClick={accept}>
            Include new recipients
          </Button>
        </div>
      ) : null}
      {missing ? (
        <p className="text-[13px] text-warning">
          Add the person who should answer or remove the request.
        </p>
      ) : null}
    </>
  );
}

interface AddProps {
  readonly reader: Reader;
  readonly item: InboxItem;
  readonly named?: string[];
  readonly onAdded: (item: InboxItem, added?: string[]) => void;
  readonly onCancel: () => void;
}

function useAdd({ reader, item, named, onAdded }: AddProps) {
  const [chosen, setChosen] = useState<string[]>(named ?? []);
  const [pending, setPending] = useState(false);
  const [version] = useState(item.version);
  const action = useAction({ again: true });
  const [conflict, setConflict] = useState(false);
  const stale = conflict || version !== item.version;
  const add = async () => {
    if (stale) {
      onAdded(await reader.api.inboxGet(item.id));
      return;
    }
    try {
      const updated = await reader.api.inboxAdd({
        id: item.id,
        version,
        people: chosen,
        confirmHistory: true,
      });
      onAdded(updated, chosen);
    } catch (error) {
      if (!hasCode(error, "conflict")) {
        throw error;
      }
      setConflict(true);
    }
  };
  return { chosen, setChosen, pending, setPending, stale, action, add };
}

function historyReaders(people: string[]) {
  if (!people.length) {
    return "Anyone you add";
  }
  return people.length > 3 ? `These ${String(people.length)} people` : listed(people);
}

function HistoryWarning({
  chosen,
  fromMention,
  stale,
}: {
  readonly chosen: string[];
  readonly fromMention: boolean;
  readonly stale: boolean;
}) {
  return (
    <>
      <DialogDescription className="wrap-anywhere">
        {stale ? (
          "No one was added. Review the latest messages before sharing this thread."
        ) : (
          <>
            {historyReaders(chosen)} will see everything already said, including files and requests.
            {fromMention ? " You can review your reply before sending it." : null}
          </>
        )}
      </DialogDescription>
      {fromMention && !stale && chosen.length > 3 ? <Audience people={chosen} /> : null}
    </>
  );
}

export function AddPeople(props: AddProps): ReactNode {
  const { reader, item, named, onCancel } = props;
  const { chosen, setChosen, pending, setPending, stale, action, add } = useAdd(props);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !action.busy) {
          onCancel();
        }
      }}
    >
      <DialogContent className="max-h-[calc(100dvh-2rem)] grid-cols-[minmax(0,1fr)] overflow-y-auto">
        <DialogTitle>{stale ? "The thread changed" : "Add to this thread?"}</DialogTitle>
        <HistoryWarning chosen={chosen} fromMention={named !== undefined} stale={stale} />
        {!named && !stale ? (
          <People
            label="Add coworkers"
            directory={reader.directory}
            omit={item.participants}
            selected={chosen}
            onChange={setChosen}
            onPending={setPending}
            me={reader.me}
          />
        ) : null}
        <Problem text={action.problem} />
        <DialogFooter>
          <Button variant="ghost" disabled={action.busy} onClick={onCancel}>
            Cancel
          </Button>
          <Button
            disabled={action.busy || (!stale && (pending || !chosen.length))}
            onClick={() => {
              action.run(add);
            }}
          >
            {stale ? "Review thread" : "Add to thread"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function showReview(node: HTMLDivElement | null) {
  node?.scrollIntoView({ block: "nearest" });
}

interface IncludeProps {
  readonly props: {
    readonly reader: Reader;
    readonly item?: InboxItem;
    readonly to: string[];
    readonly onSent: (item: InboxItem) => void;
  };
  readonly outside: string[];
  readonly confirm: () => void;
  readonly busy: boolean;
  readonly accept: (added: string[]) => void;
  readonly cancel: () => void;
}

export function Include({
  props,
  outside,
  confirm,
  busy,
  accept,
  cancel,
}: IncludeProps): ReactNode {
  const { reader, item, onSent } = props;
  if (item) {
    return (
      <AddPeople
        reader={reader}
        item={item}
        named={outside}
        onCancel={cancel}
        onAdded={(updated, added) => {
          if (added) {
            accept(added);
          }
          cancel();
          onSent(updated);
        }}
      />
    );
  }
  return (
    <div
      ref={showReview}
      aria-live="polite"
      className="flex scroll-mb-2 flex-wrap items-center gap-2 text-[13px]"
    >
      <div className="min-w-0 wrap-anywhere">
        {props.to.length + outside.length > 3 ? (
          <>
            Include {shortList(outside)}?<Audience people={[...outside, ...props.to]} />
          </>
        ) : (
          <>Send to {listed([...props.to, ...outside])}?</>
        )}
      </div>
      <Button size="sm" variant="outline" disabled={busy} onClick={confirm}>
        Confirm and send
      </Button>
      <Button size="sm" variant="ghost" disabled={busy} onClick={cancel}>
        Cancel
      </Button>
    </div>
  );
}
