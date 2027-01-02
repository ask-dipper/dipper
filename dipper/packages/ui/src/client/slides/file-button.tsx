// A button that opens the computer's file picker.
import { useRef, type ReactNode } from "react";

export function FileButton({
  accept,
  label,
  className,
  onPick,
  children,
}: {
  readonly accept: string;
  /** What the picker is for. */
  readonly label: string;
  readonly className: string;
  readonly onPick: (file: File) => void;
  readonly children: ReactNode;
}): ReactNode {
  const picker = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={picker}
        type="file"
        hidden
        accept={accept}
        aria-label={label}
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          if (file !== undefined) {
            onPick(file);
          }
        }}
      />
      <button type="button" onClick={() => picker.current?.click()} className={className}>
        {children}
      </button>
    </>
  );
}
