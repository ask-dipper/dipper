import { listed } from "@dipper/core/browser";
import type { ReactNode } from "react";
import { ArrowLeftIcon } from "lucide-react";
import { useState } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { Input } from "../../../vendor/shadcn/input.tsx";
import { reportInboxChanged } from "../../data/change-signal.ts";
import { COLUMN, type OpenThread, type Reader } from "./model.ts";
import { People } from "./people.tsx";
import { Composer } from "./reply.tsx";
import { FIELD } from "./compose-attachments.tsx";

export function MessageHeading({
  onClose,
  children,
}: {
  readonly onClose: () => void;
  readonly children: string;
}): ReactNode {
  return (
    <header className="flex items-center gap-2">
      <Button variant="ghost" size="icon-sm" aria-label="Back to inbox" onClick={onClose}>
        <ArrowLeftIcon />
      </Button>
      <h2 className="text-[20px] font-semibold tracking-tight">{children}</h2>
    </header>
  );
}

function Subject({
  subject,
  setSubject,
}: {
  readonly subject: string;
  readonly setSubject: (text: string) => void;
}) {
  return (
    <label className={FIELD}>
      Subject
      <Input
        placeholder="What’s this about?"
        maxLength={160}
        value={subject}
        onChange={(e) => {
          setSubject(e.target.value);
        }}
      />
    </label>
  );
}

export function NewMessage({
  reader,
  onOpen,
}: {
  readonly reader: Reader;
  readonly onOpen: OpenThread;
}): ReactNode {
  const [to, setTo] = useState<string[]>([]);
  const [subject, setSubject] = useState("");
  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5 sm:px-8">
      <div className={`${COLUMN} flex flex-col gap-5`}>
        <MessageHeading
          onClose={() => {
            onOpen(undefined);
          }}
        >
          New message
        </MessageHeading>
        <People
          label="To"
          directory={reader.directory}
          omit={[reader.me]}
          selected={to}
          onChange={setTo}
        />
        <p className="-mt-3 text-[13px] wrap-anywhere text-fg-2">
          {!to.length
            ? "Leave everyone unchecked to send a note to yourself."
            : `Sharing with ${listed(to)}`}
        </p>
        <Subject {...{ subject, setSubject }} />
        <Composer
          reader={reader}
          to={to}
          subject={subject}
          onInclude={(people) => {
            setTo([...new Set([...to, ...people])]);
          }}
          onSent={(item) => {
            reportInboxChanged();
            onOpen(item.id);
          }}
        />
        <p className="text-[12.5px] text-fg-2">
          Mention @Dipper for a reply everyone here can see. Only requests that need an answer also
          send email.
        </p>
      </div>
    </div>
  );
}
