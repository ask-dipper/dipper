// What the pages under /connect share: the card that asks one question, and the buttons that
// answer it.
import type { ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";

export function Card({ children }: { readonly children: ReactNode }): ReactNode {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-2xl flex-col justify-center px-2 py-4 sm:p-6">
      <div className="flex flex-col gap-5 rounded-card bg-card px-4 py-5 shadow-card sm:p-8">
        {children}
      </div>
    </main>
  );
}

export function AnswerButton(props: {
  readonly label: string;
  readonly answered: boolean;
  readonly onClick: () => void;
  readonly variant?: "outline" | "ghost";
}): ReactNode {
  return (
    <Button
      variant={props.variant ?? "default"}
      className={`h-auto min-h-11 whitespace-normal px-2 py-2 text-label transition-colors sm:min-h-10 sm:px-4 sm:text-body ${
        props.variant === "ghost"
          ? "bg-(--theme-accent-coral-tint) text-(--theme-accent-coral-strong) hover:bg-(--theme-accent-coral-tint) hover:text-(--theme-accent-coral-strong) hover:ring-1 hover:ring-inset hover:ring-current"
          : ""
      }`}
      disabled={props.answered}
      onClick={props.onClick}
    >
      {props.label}
    </Button>
  );
}
