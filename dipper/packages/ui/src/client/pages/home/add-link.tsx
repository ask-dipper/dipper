import { useState, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { Input } from "../../../vendor/shadcn/input.tsx";
import { Problem } from "../../states/problem.tsx";
import { safeAddress } from "./additions.ts";
import { newId, useDesk } from "./desk.ts";
import { usePanelFocus } from "./frames.ts";

/** Asks where a link goes before it lands on Home. */
export function AddLink({ address }: { readonly address: string }): ReactNode {
  const { edit, close } = useDesk();
  const ref = usePanelFocus<HTMLInputElement>();
  const [target, url] = useState(address);
  const [name, title] = useState("");
  const [problem, warn] = useState<string>();
  const add = (): void => {
    const label = name.trim();
    const safe = safeAddress(target);
    if (safe === undefined) {
      warn("Use an HTTPS address without a username or password.");
      return;
    }
    const item = { id: newId(), kind: "link" as const, target: safe };
    edit({ op: "add", item: label ? { ...item, name: label } : item });
    close();
  };
  return (
    <form
      className="flex flex-col gap-4 border-t p-4 text-[13px]"
      onSubmit={(event) => {
        event.preventDefault();
        add();
      }}
    >
      <label className="flex flex-col gap-1">
        Link address
        <Input
          ref={ref}
          type="url"
          placeholder="https://"
          value={target}
          maxLength={2048}
          required
          onChange={(event) => {
            url(event.target.value);
          }}
        />
      </label>
      <label className="flex flex-col gap-1">
        Name on Home (optional)
        <Input
          value={name}
          maxLength={100}
          onChange={(event) => {
            title(event.target.value);
          }}
        />
      </label>
      <Problem text={problem} />
      <Button type="submit" className="self-start">
        Add link
      </Button>
    </form>
  );
}
