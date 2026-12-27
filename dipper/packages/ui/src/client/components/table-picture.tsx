// A table cell's picture (concept/apps.md#images-and-links): small in its row, and larger in a
// popup when someone clicks it.
import { useState, type ReactNode } from "react";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "../../vendor/shadcn/dialog.tsx";
import { cn } from "../../vendor/shadcn/utils.ts";

interface TablePictureProps {
  /** The address of the small picture. */
  readonly src: string;
  /** The address of the picture the popup shows. */
  readonly large: string;
  /** What the picture is of, such as the product the row is about. */
  readonly name: string;
}

/** A picture from an outside host, which learns nothing of the page. Blank if it fails. */
export function TablePicture({ src, large, name }: TablePictureProps): ReactNode {
  const [failed, setFailed] = useState(false);
  return failed ? null : (
    <Dialog>
      <DialogTrigger
        aria-label={`Enlarge ${name}`}
        className="block size-10 cursor-zoom-in overflow-hidden rounded-md bg-sunken"
      >
        <img
          src={src}
          alt=""
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          className="size-full object-cover"
          onError={() => {
            setFailed(true);
          }}
        />
      </DialogTrigger>
      <DialogContent className="rounded-card bg-popover shadow-pop sm:max-w-2xl">
        <DialogTitle className="pr-8 leading-snug wrap-anywhere">{name}</DialogTitle>
        <DialogDescription className="sr-only">A larger picture.</DialogDescription>
        <LargePicture src={src} large={large} name={name} />
      </DialogContent>
    </Dialog>
  );
}

/**
 * The large picture over the small one, which gives the popup the picture's shape before the large
 * one loads, and stays if it never does. A click on it, or on the space beside a tall one, closes the
 * popup, since that space looks like it's outside. The keyboard has Escape and the Close button.
 */
function LargePicture({ src, large, name }: TablePictureProps): ReactNode {
  const [loaded, setLoaded] = useState(false);
  return (
    <DialogClose tabIndex={-1} className="relative block w-full cursor-zoom-out">
      <img
        src={src}
        alt=""
        referrerPolicy="no-referrer"
        className={cn("max-h-[70vh] w-full object-contain", loaded && "invisible")}
      />
      <img
        src={large}
        alt={name}
        referrerPolicy="no-referrer"
        className={cn("absolute inset-0 size-full object-contain", !loaded && "opacity-0")}
        onLoad={() => {
          setLoaded(true);
        }}
      />
    </DialogClose>
  );
}
