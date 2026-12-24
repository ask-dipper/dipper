import type { ReactNode } from "react";
import { ArrowLeftIcon } from "lucide-react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { Input } from "../../../vendor/shadcn/input.tsx";
import { reportInboxChanged } from "../../data/change-signal.ts";
import { COLUMN, type OpenThread, type Reader } from "./model.ts";
import { People } from "./person-picker.tsx";
import { Composer } from "./reply.tsx";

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
    <Input
      aria-label="Subject"
      className="h-10 rounded-none border-0 border-b border-line px-1 text-base shadow-none focus-visible:ring-2 md:text-sm [@media(max-height:470px)]:h-8"
      placeholder="Subject (optional)"
      maxLength={160}
      value={subject}
      onChange={(e) => {
        setSubject(e.target.value);
      }}
    />
  );
}

export function NewMessage({
  reader,
  onOpen,
}: {
  readonly reader: Reader;
  readonly onOpen: OpenThread;
}): ReactNode {
  const { drafts } = reader;
  const { to, subject, search } = drafts.useHeading();
  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5 sm:px-8 [@media(max-height:470px)]:py-1">
      <div className={`${COLUMN} flex flex-col gap-5 [@media(max-height:470px)]:gap-2`}>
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
          initialSearch={search}
          onChange={(people) => {
            drafts.address({ to: people });
          }}
          onPending={(_pending, value) => {
            drafts.address({ search: value });
          }}
        />
        <Subject
          subject={subject}
          setSubject={(value) => {
            drafts.address({ subject: value });
          }}
        />
        <Composer
          reader={reader}
          to={to}
          subject={subject}
          pending={Boolean(search.trim())}
          onSent={(item) => {
            reportInboxChanged();
            onOpen(item.id);
          }}
        />
      </div>
    </div>
  );
}
