// The icon and color an app or a hub wears (concept/apps.md#icon-and-color): the Lucide icon for
// each name core lists, and the classes for each color, which styles.css takes from the theme's
// series colors. Tailwind only makes a class it reads whole, so each color's are written out.
import type { Color, Icon, Look } from "@dipper/core/browser";
import {
  ActivityIcon,
  AwardIcon,
  BanknoteIcon,
  BellIcon,
  BookOpenIcon,
  BoxesIcon,
  BriefcaseIcon,
  BuildingIcon,
  CalculatorIcon,
  CalendarIcon,
  ChartAreaIcon,
  ChartColumnIcon,
  ChartLineIcon,
  ChartPieIcon,
  ClockIcon,
  CreditCardIcon,
  DollarSignIcon,
  FactoryIcon,
  FileTextIcon,
  FlagIcon,
  FlameIcon,
  FunnelIcon,
  GaugeIcon,
  GiftIcon,
  GlobeIcon,
  HandshakeIcon,
  HeartIcon,
  LayersIcon,
  LayoutDashboardIcon,
  LeafIcon,
  LightbulbIcon,
  MailIcon,
  MapPinIcon,
  MegaphoneIcon,
  MessageCircleIcon,
  PackageIcon,
  PercentIcon,
  PiggyBankIcon,
  ReceiptIcon,
  RepeatIcon,
  RocketIcon,
  ScaleIcon,
  SearchIcon,
  ShieldCheckIcon,
  ShoppingBagIcon,
  ShoppingCartIcon,
  SparklesIcon,
  StarIcon,
  StoreIcon,
  TableIcon,
  TagIcon,
  TargetIcon,
  TrendingUpIcon,
  TruckIcon,
  UserRoundIcon,
  UsersIcon,
  WalletIcon,
  WarehouseIcon,
  WrenchIcon,
  ZapIcon,
  type LucideIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "../../vendor/shadcn/utils.ts";

export const ICON: Readonly<Record<Icon, LucideIcon>> = {
  "layout-dashboard": LayoutDashboardIcon,
  "chart-line": ChartLineIcon,
  "chart-column": ChartColumnIcon,
  "chart-area": ChartAreaIcon,
  "chart-pie": ChartPieIcon,
  "trending-up": TrendingUpIcon,
  activity: ActivityIcon,
  gauge: GaugeIcon,
  target: TargetIcon,
  table: TableIcon,
  funnel: FunnelIcon,
  calculator: CalculatorIcon,
  percent: PercentIcon,
  scale: ScaleIcon,
  "dollar-sign": DollarSignIcon,
  banknote: BanknoteIcon,
  "credit-card": CreditCardIcon,
  wallet: WalletIcon,
  receipt: ReceiptIcon,
  "piggy-bank": PiggyBankIcon,
  "shopping-cart": ShoppingCartIcon,
  "shopping-bag": ShoppingBagIcon,
  store: StoreIcon,
  tag: TagIcon,
  gift: GiftIcon,
  package: PackageIcon,
  boxes: BoxesIcon,
  truck: TruckIcon,
  warehouse: WarehouseIcon,
  factory: FactoryIcon,
  users: UsersIcon,
  "user-round": UserRoundIcon,
  heart: HeartIcon,
  handshake: HandshakeIcon,
  megaphone: MegaphoneIcon,
  mail: MailIcon,
  "message-circle": MessageCircleIcon,
  bell: BellIcon,
  search: SearchIcon,
  globe: GlobeIcon,
  "map-pin": MapPinIcon,
  calendar: CalendarIcon,
  clock: ClockIcon,
  repeat: RepeatIcon,
  layers: LayersIcon,
  briefcase: BriefcaseIcon,
  building: BuildingIcon,
  "file-text": FileTextIcon,
  "book-open": BookOpenIcon,
  wrench: WrenchIcon,
  "shield-check": ShieldCheckIcon,
  flag: FlagIcon,
  star: StarIcon,
  award: AwardIcon,
  zap: ZapIcon,
  flame: FlameIcon,
  leaf: LeafIcon,
  sparkles: SparklesIcon,
  rocket: RocketIcon,
  lightbulb: LightbulbIcon,
};

/** A tile's fill and its icon's color. */
const TINT: Readonly<Record<Color, string>> = {
  sky: "bg-look-sky/15 text-look-sky",
  honey: "bg-look-honey/15 text-look-honey",
  sage: "bg-look-sage/15 text-look-sage",
  lavender: "bg-look-lavender/15 text-look-lavender",
  teal: "bg-look-teal/15 text-look-teal",
  plum: "bg-look-plum/15 text-look-plum",
  slate: "bg-look-slate/15 text-look-slate",
  olive: "bg-look-olive/15 text-look-olive",
};

/** The color as text, for an icon with no tile behind it. */
const INK: Readonly<Record<Color, string>> = {
  sky: "text-look-sky",
  honey: "text-look-honey",
  sage: "text-look-sage",
  lavender: "text-look-lavender",
  teal: "text-look-teal",
  plum: "text-look-plum",
  slate: "text-look-slate",
  olive: "text-look-olive",
};

/** The color as a fill, for a swatch or a dot. */
export const FILL: Readonly<Record<Color, string>> = {
  sky: "bg-look-sky",
  honey: "bg-look-honey",
  sage: "bg-look-sage",
  lavender: "bg-look-lavender",
  teal: "bg-look-teal",
  plum: "bg-look-plum",
  slate: "bg-look-slate",
  olive: "bg-look-olive",
};

/** What one without an icon wears: the plain icon for an app, or for a hub. */
const PLAIN = { app: LayoutDashboardIcon, hub: LayersIcon };

/** The icon it wears: its own, or the plain one for an app or a hub. */
export function iconOf(look: Look, hub = false): LucideIcon {
  return look.icon === undefined ? PLAIN[hub ? "hub" : "app"] : ICON[look.icon];
}

/** The class that colors a bare icon, or gray without a color. */
export const inkOf = (look: Look): string =>
  look.color === undefined ? "text-fg-3" : INK[look.color];

interface TileProps {
  readonly look?: Look | undefined;
  readonly hub?: boolean | undefined;
  /** A small tile sits in a heading, beside 14px text. */
  readonly small?: boolean | undefined;
  readonly className?: string | undefined;
}

/** The square icon before each name: an app's, or a hub's. */
export function Tile({ look = {}, hub = false, small = false, className }: TileProps): ReactNode {
  const Shown = look.icon === undefined ? PLAIN[hub ? "hub" : "app"] : ICON[look.icon];
  return (
    <span
      aria-hidden="true"
      data-color={look.color}
      className={cn(
        "flex shrink-0 items-center justify-center",
        small ? "size-7 rounded-lg" : "size-9 rounded-control",
        look.color === undefined ? "bg-sunken text-fg-2" : TINT[look.color],
        className,
      )}
    >
      <Shown className={small ? "size-4" : "size-[18px]"} />
    </span>
  );
}
