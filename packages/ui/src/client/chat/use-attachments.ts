// The images and CSV files waiting in the ask box (concept/chat.md#images): pasted or dropped,
// images shrunk and files read, and held until the message is sent or the person removes them.
import { useChatCatalog } from "./chat-catalog.ts";
import { useCallback } from "react";
import { imageType, shrinkImage, type Shrink } from "./shrink-image.ts";
import { useCsvFiles } from "./use-csv-files.ts";
import { useHeld } from "./use-held.ts";
import { MAX_IMAGES, type Attachment, type CsvFile } from "@dipper/agent/browser";

const NO_IMAGES = "This AI model can't read images.";
const TOO_MANY = `A message holds up to ${String(MAX_IMAGES)} images.`;
const UNREADABLE = "That image couldn't be added.";

export interface Attachments {
  readonly images: readonly Attachment[];
  readonly files: readonly CsvFile[];
  readonly preparing: boolean;
  /** What is being prepared, while something is. */
  readonly progress: string | undefined;
  /** Why an image or a file wasn't taken. */
  readonly note: string | undefined;
  /**
   * Takes the images and CSV files among the files. False when there are none, so a paste goes
   * on as text.
   */
  readonly add: (files: readonly File[]) => boolean;
  readonly remove: (index: number) => void;
  readonly removeFile: (index: number) => void;
  readonly clear: () => void;
}

export function useAttachments(shrink?: Shrink): Attachments {
  const images = useImages(shrink);
  const csv = useCsvFiles();
  const { add: addImages, clear: clearImages } = images;
  const { add: addFiles, clear: clearFiles } = csv;
  const add = useCallback(
    (files: readonly File[]): boolean => {
      const tookFiles = addFiles(files);
      return addImages(files) || tookFiles;
    },
    [addImages, addFiles],
  );
  const clear = useCallback(() => {
    clearImages();
    clearFiles();
  }, [clearImages, clearFiles]);
  return {
    images: images.items,
    files: csv.items,
    preparing: images.preparing || csv.preparing,
    progress: progressOf(images.preparing, csv.preparing),
    note: csv.note ?? images.note,
    add,
    remove: images.remove,
    removeFile: csv.remove,
    clear,
  };
}

function progressOf(shrinking: boolean, reading: boolean): string | undefined {
  if (shrinking) {
    return "Preparing image…";
  }
  return reading ? "Reading file…" : undefined;
}

/** The images waiting in the box. */
function useImages(shrink: Shrink = shrinkImage) {
  const sees = useChatCatalog().seesImages;
  const held = useHeld<Attachment>(UNREADABLE);
  const { left, prepare, setNote } = held;
  const add = useCallback(
    (files: readonly File[]): boolean => {
      const found = files.filter((file) => imageType(file.type) !== undefined);
      if (found.length === 0) {
        return false;
      }
      if (!sees) {
        setNote(NO_IMAGES);
        return true;
      }
      const room = found.slice(0, left(MAX_IMAGES));
      setNote(room.length < found.length ? TOO_MANY : undefined);
      prepare(room, shrink);
      return true;
    },
    [sees, shrink, left, prepare, setNote],
  );
  return { ...held, add };
}
