// The images and CSV files waiting in the ask box, each with a button that removes it, why one
// wasn't taken, and the button that attaches a file from the person's computer.
import { FileSpreadsheetIcon, PaperclipIcon, XIcon } from "lucide-react";
import { useRef, type ReactNode } from "react";
import { sizeText, bytesOf } from "./csv-files.ts";
import { dataUrl } from "./images.ts";
import type { Attachments } from "./use-attachments.ts";
import type { Attachment, CsvFile } from "@dipper/agent/browser";

const REMOVE =
  "absolute -top-1.5 -right-1.5 flex size-5 items-center justify-center rounded-full border bg-card text-fg-2 hover:bg-hover hover:text-foreground";

function RemoveButton({
  name,
  onRemove,
}: {
  readonly name: string;
  readonly onRemove: () => void;
}) {
  return (
    <button type="button" aria-label={`Remove ${name}`} onClick={onRemove} className={REMOVE}>
      <XIcon className="size-3" strokeWidth={2.5} />
    </button>
  );
}

interface ListProps<T> {
  readonly items: readonly T[];
  readonly remove: (index: number) => void;
}

function ImageList({ items, remove }: ListProps<Attachment>): ReactNode {
  return (
    <ul aria-label="Images to send" className="flex flex-wrap gap-2">
      {items.map((image, index) => {
        const name = `Image ${String(index + 1)}`;
        return (
          // Images have no ID of their own, and the same one may be attached twice.
          <li key={`${String(index)} ${image.base64.slice(-24)}`} className="relative">
            <img
              src={dataUrl(image)}
              alt={name}
              className="size-14 rounded-control border object-cover"
            />
            <RemoveButton
              name={name.toLowerCase()}
              onRemove={() => {
                remove(index);
              }}
            />
          </li>
        );
      })}
    </ul>
  );
}

/** A CSV file by its name and size, as the ask box and a sent message show it. */
export function FileChip({
  name,
  bytes,
}: {
  readonly name: string;
  readonly bytes: number;
}): ReactNode {
  return (
    <span className="flex h-14 max-w-[min(15rem,100%)] items-center gap-2 rounded-control border bg-card px-3 text-caption">
      <FileSpreadsheetIcon className="size-4 shrink-0 text-fg-2" />
      <span className="flex min-w-0 flex-col">
        <span className="truncate text-foreground">{name}</span>
        <span className="text-fg-3">{sizeText(bytes)}</span>
      </span>
    </span>
  );
}

function FileList({ items, remove }: ListProps<CsvFile>): ReactNode {
  return (
    <ul aria-label="Files to send" className="flex flex-wrap gap-2">
      {items.map((file, index) => (
        // The same file may be attached twice, so its place tells them apart.
        <li
          data-dipper-file={file.name}
          key={`${String(index)} ${file.name}`}
          className="relative max-w-full"
        >
          <FileChip name={file.name} bytes={bytesOf(file)} />
          <RemoveButton
            name={file.name}
            onRemove={() => {
              remove(index);
            }}
          />
        </li>
      ))}
    </ul>
  );
}

export function AttachmentStrip({ attached }: { readonly attached: Attachments }): ReactNode {
  const { images, files, remove, removeFile } = attached;
  const note = attached.progress ?? attached.note;
  if (images.length + files.length === 0 && note === undefined) {
    return null;
  }
  return (
    <div className="flex flex-col gap-1.5 pt-1.5 pr-2.5">
      {images.length === 0 ? null : <ImageList items={images} remove={remove} />}
      {files.length === 0 ? null : <FileList items={files} remove={removeFile} />}
      {note === undefined ? null : (
        <p role="status" className="text-caption wrap-anywhere text-fg-2">
          {note}
        </p>
      )}
    </div>
  );
}

/** Attaches CSV files and images from the person's computer, as a paste or a drop does. */
export function AttachButton({
  add,
}: {
  readonly add: (files: readonly File[]) => boolean;
}): ReactNode {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={input}
        type="file"
        multiple
        hidden
        aria-label="Files to attach"
        accept=".csv,text/csv,image/png,image/jpeg,image/gif,image/webp"
        onChange={(event) => {
          add([...(event.target.files ?? [])]);
          // The same file may be attached again after it is removed.
          event.target.value = "";
        }}
      />
      <button
        type="button"
        aria-label="Attach a file"
        onClick={() => input.current?.click()}
        className="flex size-9 shrink-0 items-center justify-center rounded-full text-fg-2 transition-colors hover:bg-hover hover:text-foreground"
      >
        <PaperclipIcon className="size-4" />
      </button>
    </>
  );
}
