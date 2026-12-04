import { ChartLine, CircleDollarSign, Megaphone, Receipt, Repeat, ShoppingBasket, Target, Undo2, UserPlus } from "lucide-react";
import type { MetricIcon as Name } from "@/data/definitions";
import { cn } from "@/lib/utils";

const icons = {
  dollar: CircleDollarSign,
  receipt: Receipt,
  basket: ShoppingBasket,
  undo: Undo2,
  repeat: Repeat,
  "user-plus": UserPlus,
  megaphone: Megaphone,
  target: Target,
} as const;

/** A metric's icon in a soft square. Metrics without one get the default chart line. */
export function MetricIcon({ name, size = 36 }: { name?: Name; size?: number }) {
  const Icon = name ? icons[name] : ChartLine;
  return (
    <span
      style={{ width: size, height: size }}
      className={cn("flex shrink-0 items-center justify-center rounded-control bg-sunken text-fg-2")}
    >
      <Icon style={{ width: size / 2, height: size / 2 }} />
    </span>
  );
}
