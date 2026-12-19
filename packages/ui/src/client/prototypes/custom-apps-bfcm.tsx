// PROTOTYPE: Bespoke Custom App ("BFCM Margin Lab") demonstrating that a Dipper custom app is NOT
// forced to use Dipper's design tokens, components, or CRM layout. Inside the isolated app canvas,
// this app brings its own self-contained visual system (Obsidian Hardware Console / Swiss Broadsheet
// Paper), custom SVG elasticity & Monte Carlo charts, interactive simulation sliders, and Dipper SDK
// hooks (governed reads, shared scenarios table, on-demand Python, and host-approved actions).
import { useId, useState, type ReactNode } from "react";
import type { HostActionRequest, Persona } from "./custom-apps-data.ts";

export interface BfcmScenario {
  readonly id: string;
  readonly name: string;
  readonly author: string;
  readonly createdAt: string;
  readonly discountPct: number;
  readonly freeShipFloor: number;
  readonly mediaMult: number;
  readonly bundleAttachPct: number;
}

export const INITIAL_BFCM_SCENARIOS: readonly BfcmScenario[] = [
  {
    id: "sc_2025",
    name: "2025 BFCM Actuals",
    author: "Cube · orders.bfcm_2025",
    createdAt: "Baseline",
    discountPct: 20,
    freeShipFloor: 65,
    mediaMult: 1.0,
    bundleAttachPct: 16,
  },
  {
    id: "sc_margin_guard",
    name: "Margin Guard 15%",
    author: "Maya Chen",
    createdAt: "Dec 17 · 16:40",
    discountPct: 15,
    freeShipFloor: 75,
    mediaMult: 1.15,
    bundleAttachPct: 26,
  },
  {
    id: "sc_vip_early",
    name: "VIP Early Access 25%",
    author: "Sarah Park",
    createdAt: "Dec 18 · 09:12",
    discountPct: 25,
    freeShipFloor: 60,
    mediaMult: 1.55,
    bundleAttachPct: 22,
  },
];

interface BfcmMetrics {
  readonly orders: number;
  readonly aov: number;
  readonly grossSales: number;
  readonly discountDrag: number;
  readonly netRevenue: number;
  readonly cogs: number;
  readonly shippingCost: number;
  readonly mediaSpend: number;
  readonly contributionProfit: number;
  readonly contributionMarginPct: number;
  readonly demandIndex: number;
}

interface SkuForecast {
  readonly sku: string;
  readonly name: string;
  readonly baseUnits: number;
  readonly stockUnits: number;
  readonly elasticity: number;
}

const HERO_SKUS: readonly SkuForecast[] = [
  { sku: "HB-500", name: "House Blend 500g", baseUnits: 1420, stockUnits: 2150, elasticity: 1.1 },
  { sku: "ER-1KG", name: "Espresso Reserve 1kg", baseUnits: 890, stockUnits: 1180, elasticity: 1.35 },
  { sku: "WR-TIN", name: "Winter Roast Gift Tin", baseUnits: 760, stockUnits: 920, elasticity: 1.55 },
  { sku: "DF-500", name: "Swiss Water Decaf 500g", baseUnits: 510, stockUnits: 980, elasticity: 0.85 },
  { sku: "TF-SET", name: "Single-Origin Tasting Flight", baseUnits: 640, stockUnits: 820, elasticity: 1.45 },
  { sku: "PO-KIT", name: "Ceramic Pour-Over Kit", baseUnits: 290, stockUnits: 410, elasticity: 1.25 },
];

interface SimParams {
  readonly discountPct: number;
  readonly freeShipFloor: number;
  readonly mediaMult: number;
  readonly bundleAttachPct: number;
}

function simulateBfcm(params: SimParams, regionScale: number): BfcmMetrics {
  const d = params.discountPct / 100;
  // Smooth non-linear demand elasticity with diminishing returns past ~28%
  const discountLift = 1 + 2.35 * d - 1.15 * d * d;
  // Paid media has diminishing marginal ROAS
  const mediaLift = Math.pow(params.mediaMult, 0.52);
  // Lower free-shipping floor lifts conversion slightly
  const shipConvLift = 1 + ((65 - params.freeShipFloor) / 65) * 0.09;
  const demandIndex = discountLift * mediaLift * shipConvLift;

  const baseOrders = Math.round(4200 * regionScale);
  const orders = Math.round(baseOrders * demandIndex);

  // Higher shipping floor nudges basket size up; bundles lift AOV cleanly
  const preDiscountAov =
    78 + (params.freeShipFloor - 65) * 0.16 + (params.bundleAttachPct - 16) * 0.62;
  const grossSales = Math.round(orders * preDiscountAov);
  const discountDrag = Math.round(grossSales * d);
  const netRevenue = grossSales - discountDrag;

  // COGS scales with pre-discount unit volume (slightly better margin on bundles)
  const cogsRate = 0.34 - (params.bundleAttachPct - 16) * 0.0012;
  const cogs = Math.round(grossSales * cogsRate);

  // Free shipping subsidy increases when floor is low
  const freeShipShare = Math.min(0.95, Math.max(0.25, 0.68 + (65 - params.freeShipFloor) * 0.007));
  const shippingCost = Math.round(orders * (3.1 + freeShipShare * 4.4));

  const baseMedia = Math.round(34000 * regionScale);
  const mediaSpend = Math.round(baseMedia * params.mediaMult);

  const contributionProfit = netRevenue - cogs - shippingCost - mediaSpend;
  const contributionMarginPct = netRevenue > 0 ? (contributionProfit / netRevenue) * 100 : 0;
  const aov = orders > 0 ? netRevenue / orders : 0;

  return {
    orders,
    aov,
    grossSales,
    discountDrag,
    netRevenue,
    cogs,
    shippingCost,
    mediaSpend,
    contributionProfit,
    contributionMarginPct,
    demandIndex,
  };
}

interface MonteCarloResult {
  readonly p10: number;
  readonly p50: number;
  readonly p90: number;
  readonly beat2025Pct: number;
  readonly bins: readonly { readonly label: string; readonly count: number; readonly profit: number }[];
  readonly ranAt: string;
}

function runDeterministicMonteCarlo(
  sim: BfcmMetrics,
  baselineProfit: number,
  params: SimParams,
): MonteCarloResult {
  // Volatility grows with media spend multiplier and extreme discount levels
  const sigma =
    sim.contributionProfit * (0.075 + Math.abs(params.mediaMult - 1) * 0.035 + (params.discountPct / 100) * 0.06);
  const p50 = Math.round(sim.contributionProfit);
  const p10 = Math.round(p50 - 1.28 * sigma);
  const p90 = Math.round(p50 + 1.28 * sigma);

  const z = sigma > 0 ? (p50 - baselineProfit) / sigma : 0;
  const approxBeat = Math.round(Math.min(99, Math.max(1, 50 + z * 34)));

  const binCount = 15;
  const minVal = p50 - 2.4 * sigma;
  const maxVal = p50 + 2.4 * sigma;
  const step = (maxVal - minVal) / binCount;

  const bins = Array.from({ length: binCount }, (_, idx) => {
    const center = minVal + (idx + 0.5) * step;
    const dist = (center - p50) / Math.max(1, sigma);
    const bell = Math.exp(-0.5 * dist * dist);
    const wobble = 1 + Math.sin(idx * 2.1 + params.discountPct) * 0.06;
    return {
      label: formatK(center),
      profit: Math.round(center),
      count: Math.max(40, Math.round(bell * 1680 * wobble)),
    };
  });

  return {
    p10,
    p50,
    p90,
    beat2025Pct: approxBeat,
    bins,
    ranAt: "184 ms · 10,000 trials",
  };
}

function formatK(value: number): string {
  const sign = value < 0 ? "-" : "";
  const abs = Math.abs(value);
  if (abs >= 1000) {
    return `${sign}£${(abs / 1000).toFixed(1)}k`;
  }
  return `${sign}£${Math.round(abs).toString()}`;
}

function formatDeltaK(delta: number): string {
  const prefix = delta >= 0 ? "+" : "";
  return `${prefix}${formatK(delta)}`;
}

interface Palette {
  readonly bg: string;
  readonly panel: string;
  readonly raised: string;
  readonly border: string;
  readonly borderStrong: string;
  readonly ink: string;
  readonly inkMuted: string;
  readonly inkDim: string;
  readonly accent: string;
  readonly accentSoft: string;
  readonly good: string;
  readonly goodSoft: string;
  readonly warn: string;
  readonly warnSoft: string;
  readonly bad: string;
  readonly badSoft: string;
  readonly revLine: string;
  readonly gridLine: string;
  readonly fontDisplay: string;
  readonly fontMono: string;
}

const OBSIDIAN_PALETTE: Palette = {
  bg: "#0b0d11",
  panel: "#12151c",
  raised: "#181c26",
  border: "#232836",
  borderStrong: "#353d52",
  ink: "#f4f1ea",
  inkMuted: "#9aa3b2",
  inkDim: "#687285",
  accent: "#ff5a1f",
  accentSoft: "rgba(255, 90, 31, 0.16)",
  good: "#2ceaa3",
  goodSoft: "rgba(44, 234, 163, 0.14)",
  warn: "#ffb020",
  warnSoft: "rgba(255, 176, 32, 0.16)",
  bad: "#ff4d6d",
  badSoft: "rgba(255, 77, 109, 0.16)",
  revLine: "#7c8ba5",
  gridLine: "#1e2330",
  fontDisplay: '"Space Grotesk", "Helvetica Neue", Arial, sans-serif',
  fontMono: 'ui-monospace, "SFMono-Regular", Menlo, Monaco, Consolas, monospace',
};

const BROADSHEET_PALETTE: Palette = {
  bg: "#f4efe4",
  panel: "#fbf8f1",
  raised: "#ede5d5",
  border: "#d5cbb8",
  borderStrong: "#18181b",
  ink: "#141413",
  inkMuted: "#555148",
  inkDim: "#7d7669",
  accent: "#1d4ed8",
  accentSoft: "rgba(29, 78, 216, 0.1)",
  good: "#117a4d",
  goodSoft: "rgba(17, 122, 77, 0.12)",
  warn: "#b45309",
  warnSoft: "rgba(180, 83, 9, 0.13)",
  bad: "#be123c",
  badSoft: "rgba(190, 18, 60, 0.12)",
  revLine: "#7d7669",
  gridLine: "#e2d9c8",
  fontDisplay: 'Georgia, "Iowan Old Style", "Times New Roman", serif',
  fontMono: 'ui-monospace, "SFMono-Regular", Menlo, Monaco, Consolas, monospace',
};

export interface BfcmScenarioLabProps {
  readonly persona: Persona;
  readonly scenarios: readonly BfcmScenario[];
  readonly onSaveScenario: (scenario: BfcmScenario) => void;
  readonly onRequestAction: (request: HostActionRequest) => void;
  readonly onSdkEvent: (event: string) => void;
}

export function BfcmScenarioLab({
  persona,
  scenarios,
  onSaveScenario,
  onRequestAction,
  onSdkEvent,
}: BfcmScenarioLabProps): ReactNode {
  const profitFillId = useId();
  const [skin, setSkin] = useState<"obsidian" | "broadsheet">("obsidian");
  const [discountPct, setDiscountPct] = useState<number>(22);
  const [freeShipFloor, setFreeShipFloor] = useState<number>(60);
  const [mediaMult, setMediaMult] = useState<number>(1.3);
  const [bundleAttachPct, setBundleAttachPct] = useState<number>(22);

  const [compareScenarioId, setCompareScenarioId] = useState<string>("sc_2025");
  const [scenarioDraftName, setScenarioDraftName] = useState<string>("");
  const [mcResult, setMcResult] = useState<MonteCarloResult | null>(null);
  const [mcRunning, setMcRunning] = useState<boolean>(false);

  const pal = skin === "obsidian" ? OBSIDIAN_PALETTE : BROADSHEET_PALETTE;
  const regionScale = persona.allowedRegions.length === 1 ? 0.42 : 1.0;
  const scopeTag =
    persona.allowedRegions.length === 1
      ? `UK STOREFRONT ONLY (${persona.name.toUpperCase()})`
      : "GLOBAL · UK + US + EU";

  const currentParams: SimParams = {
    discountPct,
    freeShipFloor,
    mediaMult,
    bundleAttachPct,
  };

  const sim = simulateBfcm(currentParams, regionScale);
  const compareScenario =
    scenarios.find((s) => s.id === compareScenarioId) ?? scenarios[0] ?? INITIAL_BFCM_SCENARIOS[0];
  const baseline = simulateBfcm(
    {
      discountPct: compareScenario?.discountPct ?? 20,
      freeShipFloor: compareScenario?.freeShipFloor ?? 65,
      mediaMult: compareScenario?.mediaMult ?? 1.0,
      bundleAttachPct: compareScenario?.bundleAttachPct ?? 16,
    },
    regionScale,
  );

  const profitDelta = sim.contributionProfit - baseline.contributionProfit;
  const revDelta = sim.netRevenue - baseline.netRevenue;
  const marginPtDelta = sim.contributionMarginPct - baseline.contributionMarginPct;

  // Sweep 0%..45% discount for the live SVG elasticity curve
  const curvePoints = Array.from({ length: 46 }, (_, pct) => {
    const res = simulateBfcm({ ...currentParams, discountPct: pct }, regionScale);
    return {
      pct,
      netRevenue: res.netRevenue,
      profit: res.contributionProfit,
    };
  });

  const bestPoint = curvePoints.reduce(
    (best, pt) => (pt.profit > best.profit ? pt : best),
    curvePoints[0] ?? { pct: 0, netRevenue: 0, profit: 0 },
  );
  const maxY = Math.max(
    1,
    ...curvePoints.map((pt) => Math.max(pt.netRevenue, pt.profit)),
  );
  const chartW = 540;
  const chartH = 196;
  const padL = 48;
  const padR = 16;
  const padT = 18;
  const padB = 26;
  const innerW = chartW - padL - padR;
  const innerH = chartH - padT - padB;

  const toX = (pct: number) => padL + (pct / 45) * innerW;
  const toY = (val: number) => padT + innerH - (Math.max(0, val) / (maxY * 1.08)) * innerH;

  const revPath = curvePoints
    .map((pt, i) => `${i === 0 ? "M" : "L"}${toX(pt.pct).toFixed(1)},${toY(pt.netRevenue).toFixed(1)}`)
    .join(" ");
  const profitPath = curvePoints
    .map((pt, i) => `${i === 0 ? "M" : "L"}${toX(pt.pct).toFixed(1)},${toY(pt.profit).toFixed(1)}`)
    .join(" ");
  const profitAreaPath = `${profitPath} L${toX(45).toFixed(1)},${(padT + innerH).toFixed(1)} L${toX(0).toFixed(1)},${(padT + innerH).toFixed(1)} Z`;

  const applyPreset = (
    label: string,
    next: SimParams,
  ) => {
    setDiscountPct(next.discountPct);
    setFreeShipFloor(next.freeShipFloor);
    setMediaMult(next.mediaMult);
    setBundleAttachPct(next.bundleAttachPct);
    setMcResult(null);
    onSdkEvent(`app.local("bfcm-lab", { preset: "${label}" }) · 0ms browser compute`);
  };

  const handleRunMonteCarlo = () => {
    setMcRunning(true);
    onSdkEvent(
      `dipper.python.run("functions/simulate_bfcm.py", { discount: ${String(discountPct)}, media: ${mediaMult.toFixed(1)}, trials: 10000 })`,
    );
    window.setTimeout(() => {
      setMcResult(runDeterministicMonteCarlo(sim, baseline.contributionProfit, currentParams));
      setMcRunning(false);
    }, 320);
  };

  const handleSaveCurrentScenario = () => {
    if (!persona.canEditApp) {
      return;
    }
    const name = scenarioDraftName.trim();
    if (name === "") {
      return;
    }
    const saved: BfcmScenario = {
      id: `sc_${String(Date.now())}`,
      name,
      author: persona.name,
      createdAt: "Just now",
      discountPct,
      freeShipFloor,
      mediaMult,
      bundleAttachPct,
    };
    onSaveScenario(saved);
    setScenarioDraftName("");
    onSdkEvent(`dipper.tables.insert("bfcm_scenarios", { name: "${name}", discount: ${String(discountPct)} })`);
  };

  const skuForecasts = HERO_SKUS.map((item) => {
    const scaledBase = Math.round(item.baseUnits * regionScale);
    const scaledStock = Math.round(item.stockUnits * regionScale);
    const demandBoost = 1 + (sim.demandIndex - 1) * item.elasticity;
    const projectedUnits = Math.round(scaledBase * Math.max(0.4, demandBoost));
    const sellThroughPct = Math.round((projectedUnits / Math.max(1, scaledStock)) * 100);
    return {
      ...item,
      scaledStock,
      projectedUnits,
      sellThroughPct,
    };
  });

  const stockoutCount = skuForecasts.filter((s) => s.sellThroughPct >= 100).length;

  const pnlRows = [
    {
      label: "Gross merchandise sales",
      simVal: sim.grossSales,
      baseVal: baseline.grossSales,
      isCost: false,
    },
    {
      label: `Promo discount (${String(discountPct)}%)`,
      simVal: -sim.discountDrag,
      baseVal: -baseline.discountDrag,
      isCost: true,
    },
    {
      label: "COGS (coffee & packaging)",
      simVal: -sim.cogs,
      baseVal: -baseline.cogs,
      isCost: true,
    },
    {
      label: "Shipping & fulfilment",
      simVal: -sim.shippingCost,
      baseVal: -baseline.shippingCost,
      isCost: true,
    },
    {
      label: `Paid media (${mediaMult.toFixed(1)}×)`,
      simVal: -sim.mediaSpend,
      baseVal: -baseline.mediaSpend,
      isCost: true,
    },
  ];

  const maxBinCount = mcResult ? Math.max(1, ...mcResult.bins.map((b) => b.count)) : 1;

  return (
    <div
      style={{
        backgroundColor: pal.bg,
        color: pal.ink,
        fontFamily: pal.fontDisplay,
      }}
      className="flex h-full min-h-0 flex-col overflow-hidden select-none"
    >
      {/* Bespoke App Header Strip — zero Dipper chrome, its own editorial/hardware identity */}
      <div
        style={{
          borderBottom: `1px solid ${pal.border}`,
          backgroundColor: pal.panel,
        }}
        className="flex flex-wrap items-center justify-between gap-3 px-5 py-3"
      >
        <div className="flex flex-wrap items-center gap-3">
          <div
            style={{
              backgroundColor: pal.accent,
              color: "#ffffff",
              fontFamily: pal.fontMono,
            }}
            className="px-2 py-0.5 text-[11px] font-bold tracking-[0.14em] uppercase"
          >
            BFCM // 26
          </div>
          <h2 className="text-[17px] font-bold tracking-tight">
            Margin &amp; Elasticity War Room
          </h2>
          <span
            style={{
              border: `1px solid ${pal.borderStrong}`,
              color: pal.inkMuted,
              fontFamily: pal.fontMono,
            }}
            className="px-2 py-0.5 text-[10.5px] tracking-[0.08em] uppercase"
          >
            {scopeTag}
          </span>
          <span
            style={{
              color: pal.inkDim,
              fontFamily: pal.fontMono,
            }}
            className="hidden text-[10.5px] tracking-[0.06em] uppercase xl:inline"
          >
            CUSTOM CSS · ZERO DIPPER TOKENS
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* App-owned bespoke theme switch (independent of Dipper's light/dark theme) */}
          <div
            style={{
              border: `1px solid ${pal.border}`,
              backgroundColor: pal.bg,
              fontFamily: pal.fontMono,
            }}
            className="flex items-center p-0.5 text-[10.5px]"
          >
            <button
              type="button"
              onClick={() => {
                setSkin("obsidian");
              }}
              style={{
                backgroundColor: skin === "obsidian" ? pal.accent : "transparent",
                color: skin === "obsidian" ? "#ffffff" : pal.inkMuted,
              }}
              className="px-2 py-1 font-semibold tracking-wider uppercase transition-colors"
            >
              Obsidian
            </button>
            <button
              type="button"
              onClick={() => {
                setSkin("broadsheet");
              }}
              style={{
                backgroundColor: skin === "broadsheet" ? pal.accent : "transparent",
                color: skin === "broadsheet" ? "#ffffff" : pal.inkMuted,
              }}
              className="px-2 py-1 font-semibold tracking-wider uppercase transition-colors"
            >
              Broadsheet
            </button>
          </div>

          <button
            type="button"
            onClick={() => {
              onRequestAction({
                command: "app.create_report",
                title: "Create BFCM executive margin briefing",
                summary:
                  "Publishes a governed Dipper briefing comparing your live BFCM scenario against 2025 actuals.",
                payload: {
                  discount_pct: `${String(discountPct)}%`,
                  free_ship_floor: `£${String(freeShipFloor)}`,
                  media_multiplier: `${mediaMult.toFixed(1)}x`,
                  projected_profit: formatK(sim.contributionProfit),
                  scope: scopeTag,
                },
                consequence:
                  "Creates a read-only Dipper briefing accessible to the finance workspace. Does not change store prices or ad budgets.",
              });
            }}
            style={{
              border: `1px solid ${pal.borderStrong}`,
              backgroundColor: pal.raised,
              color: pal.ink,
              fontFamily: pal.fontMono,
            }}
            className="px-2.5 py-1.5 text-[11px] font-semibold tracking-wider uppercase transition-opacity hover:opacity-85"
          >
            Export briefing →
          </button>

          <button
            type="button"
            onClick={() => {
              onRequestAction({
                command: "model.propose",
                title: "Propose BFCM elasticity model for nightly runs",
                summary:
                  "Opens a reviewed PR in Acme's repo to schedule functions/simulate_bfcm.py against live Shopify & Meta spend.",
                payload: {
                  script: "functions/simulate_bfcm.py",
                  target_discount_pct: discountPct,
                  expected_margin_pct: `${sim.contributionMarginPct.toFixed(1)}%`,
                  schedule: "Daily 06:00 UTC (Nov 15 – Dec 3)",
                },
                consequence:
                  "Creates a draft pull request for developer review. Nothing deploys or schedules until approved.",
              });
            }}
            style={{
              backgroundColor: pal.accent,
              color: "#ffffff",
              fontFamily: pal.fontMono,
            }}
            className="px-2.5 py-1.5 text-[11px] font-bold tracking-wider uppercase transition-opacity hover:opacity-90"
          >
            Propose model
          </button>
        </div>
      </div>

      {/* Scrollable Instrument Body */}
      <div className="min-h-0 flex-1 overflow-y-auto p-5">
        <div className="mx-auto max-w-[1380px] space-y-4">
          {/* Top Telemetry KPI Strip */}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {[
              {
                kicker: "NET REVENUE · SIM",
                value: formatK(sim.netRevenue),
                delta: formatDeltaK(revDelta),
                deltaPositive: revDelta >= 0,
                sub: `vs. ${compareScenario?.name ?? "Baseline"} (${formatK(baseline.netRevenue)})`,
              },
              {
                kicker: "CONTRIBUTION PROFIT",
                value: formatK(sim.contributionProfit),
                delta: formatDeltaK(profitDelta),
                deltaPositive: profitDelta >= 0,
                sub: `Peak profit @ ${String(bestPoint.pct)}% off (${formatK(bestPoint.profit)})`,
                highlight: true,
              },
              {
                kicker: "CONTRIBUTION MARGIN",
                value: `${sim.contributionMarginPct.toFixed(1)}%`,
                delta: `${marginPtDelta >= 0 ? "+" : ""}${marginPtDelta.toFixed(1)} pts`,
                deltaPositive: marginPtDelta >= 0,
                sub: `Baseline: ${baseline.contributionMarginPct.toFixed(1)}%`,
              },
              {
                kicker: "ORDERS & NET AOV",
                value: sim.orders.toLocaleString("en-GB"),
                delta: `£${sim.aov.toFixed(2)} AOV`,
                deltaPositive: stockoutCount === 0,
                sub:
                  stockoutCount > 0
                    ? `${String(stockoutCount)} hero SKU${stockoutCount === 1 ? "" : "s"} projected to stock out`
                    : "All 6 hero SKUs covered by warehouse stock",
              },
            ].map((kpi) => (
              <div
                key={kpi.kicker}
                style={{
                  backgroundColor: pal.panel,
                  border: `1px solid ${kpi.highlight === true ? pal.accent : pal.border}`,
                }}
                className="flex flex-col justify-between p-4"
              >
                <div className="flex items-center justify-between gap-2">
                  <span
                    style={{ color: pal.inkDim, fontFamily: pal.fontMono }}
                    className="text-[10.5px] font-semibold tracking-[0.1em] uppercase"
                  >
                    {kpi.kicker}
                  </span>
                  <span
                    style={{
                      backgroundColor: kpi.deltaPositive ? pal.goodSoft : pal.badSoft,
                      color: kpi.deltaPositive ? pal.good : pal.bad,
                      fontFamily: pal.fontMono,
                    }}
                    className="px-1.5 py-0.5 text-[11px] font-semibold tabular-nums"
                  >
                    {kpi.delta}
                  </span>
                </div>
                <div
                  style={{ fontFamily: pal.fontMono }}
                  className="mt-2 text-[28px] font-bold leading-none tracking-tight tabular-nums"
                >
                  {kpi.value}
                </div>
                <p
                  style={{ color: pal.inkMuted, fontFamily: pal.fontMono }}
                  className="mt-2 truncate text-[11px]"
                >
                  {kpi.sub}
                </p>
              </div>
            ))}
          </div>

          {/* Main 12-column Workbench Grid */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            {/* LEFT 4 COLS: Tactile Controls + Saved Scenarios */}
            <div className="space-y-4 lg:col-span-4">
              {/* Control Console */}
              <section
                style={{
                  backgroundColor: pal.panel,
                  border: `1px solid ${pal.border}`,
                }}
                className="p-4"
              >
                <div className="flex items-center justify-between">
                  <span
                    style={{ color: pal.inkDim, fontFamily: pal.fontMono }}
                    className="text-[11px] font-bold tracking-[0.12em] uppercase"
                  >
                    01 // LEVERS (INSTANT JS)
                  </span>
                  <span
                    style={{ color: pal.accent, fontFamily: pal.fontMono }}
                    className="text-[10.5px] font-semibold"
                  >
                    NO LLM CALL
                  </span>
                </div>

                {/* Presets */}
                <div className="mt-3 grid grid-cols-2 gap-1.5">
                  {[
                    {
                      label: "2025 Actuals",
                      params: { discountPct: 20, freeShipFloor: 65, mediaMult: 1.0, bundleAttachPct: 16 },
                    },
                    {
                      label: "Margin Guard",
                      params: { discountPct: 15, freeShipFloor: 75, mediaMult: 1.15, bundleAttachPct: 26 },
                    },
                    {
                      label: "Peak Profit",
                      params: { discountPct: bestPoint.pct, freeShipFloor: 70, mediaMult: 1.25, bundleAttachPct: 24 },
                    },
                    {
                      label: "Volume Blitz",
                      params: { discountPct: 35, freeShipFloor: 45, mediaMult: 2.3, bundleAttachPct: 18 },
                    },
                  ].map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => {
                        applyPreset(preset.label, preset.params);
                      }}
                      style={{
                        border: `1px solid ${pal.border}`,
                        backgroundColor: pal.raised,
                        color: pal.ink,
                        fontFamily: pal.fontMono,
                      }}
                      className="px-2.5 py-1.5 text-left text-[11px] font-medium transition-opacity hover:opacity-80"
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>

                {/* Sliders */}
                <div className="mt-4 space-y-4">
                  {[
                    {
                      id: "bfcm-discount",
                      label: "Sitewide Discount",
                      display: `${String(discountPct)}%`,
                      min: 0,
                      max: 45,
                      step: 1,
                      value: discountPct,
                      hint:
                        discountPct > bestPoint.pct + 4
                          ? `Past profit peak (${String(bestPoint.pct)}%)`
                          : discountPct < bestPoint.pct - 4
                            ? `Room to grow volume (peak ${String(bestPoint.pct)}%)`
                            : "Near profit-maximizing zone",
                      onChange: (v: number) => {
                        setDiscountPct(v);
                        setMcResult(null);
                      },
                    },
                    {
                      id: "bfcm-shipping",
                      label: "Free Shipping Floor",
                      display: `£${String(freeShipFloor)}`,
                      min: 30,
                      max: 120,
                      step: 5,
                      value: freeShipFloor,
                      hint: "Lower floor boosts conversion; higher lifts basket size",
                      onChange: (v: number) => {
                        setFreeShipFloor(v);
                        setMcResult(null);
                      },
                    },
                    {
                      id: "bfcm-media",
                      label: "Paid Media Spend",
                      display: `${mediaMult.toFixed(1)}×`,
                      min: 0.5,
                      max: 3.0,
                      step: 0.1,
                      value: mediaMult,
                      hint: `${formatK(sim.mediaSpend)} total spend (diminishing ROAS)`,
                      onChange: (v: number) => {
                        setMediaMult(v);
                        setMcResult(null);
                      },
                    },
                    {
                      id: "bfcm-bundle",
                      label: "Gift Bundle Attach",
                      display: `${String(bundleAttachPct)}%`,
                      min: 5,
                      max: 40,
                      step: 1,
                      value: bundleAttachPct,
                      hint: "Lifts pre-discount AOV & lowers blended COGS",
                      onChange: (v: number) => {
                        setBundleAttachPct(v);
                        setMcResult(null);
                      },
                    },
                  ].map((slider) => (
                    <div key={slider.id}>
                      <div className="flex items-baseline justify-between">
                        <label
                          htmlFor={slider.id}
                          style={{ color: pal.ink }}
                          className="text-[12.5px] font-semibold"
                        >
                          {slider.label}
                        </label>
                        <span
                          style={{ color: pal.accent, fontFamily: pal.fontMono }}
                          className="text-[14px] font-bold tabular-nums"
                        >
                          {slider.display}
                        </span>
                      </div>
                      <input
                        id={slider.id}
                        type="range"
                        min={slider.min}
                        max={slider.max}
                        step={slider.step}
                        value={slider.value}
                        onChange={(e) => {
                          slider.onChange(Number(e.target.value));
                        }}
                        style={{ accentColor: pal.accent }}
                        className="mt-1.5 h-1.5 w-full cursor-pointer"
                      />
                      <p
                        style={{ color: pal.inkDim, fontFamily: pal.fontMono }}
                        className="mt-1 text-[10.5px]"
                      >
                        {slider.hint}
                      </p>
                    </div>
                  ))}
                </div>
              </section>

              {/* Saved Shared Scenarios (bfcm_scenarios table) */}
              <section
                style={{
                  backgroundColor: pal.panel,
                  border: `1px solid ${pal.border}`,
                }}
                className="p-4"
              >
                <div className="flex items-center justify-between">
                  <span
                    style={{ color: pal.inkDim, fontFamily: pal.fontMono }}
                    className="text-[11px] font-bold tracking-[0.12em] uppercase"
                  >
                    02 // SAVED SCENARIOS ({scenarios.length})
                  </span>
                  <span
                    style={{ color: pal.inkDim, fontFamily: pal.fontMono }}
                    className="text-[10px]"
                  >
                    bfcm_scenarios
                  </span>
                </div>

                <div className="mt-3 space-y-2">
                  {scenarios.map((sc) => {
                    const scMetrics = simulateBfcm(sc, regionScale);
                    const isBaseline = sc.id === compareScenarioId;
                    return (
                      <div
                        key={sc.id}
                        style={{
                          border: `1px solid ${isBaseline ? pal.accent : pal.border}`,
                          backgroundColor: pal.raised,
                        }}
                        className="p-2.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate text-[12.5px] font-semibold">{sc.name}</span>
                          <span
                            style={{ color: pal.good, fontFamily: pal.fontMono }}
                            className="shrink-0 text-[12px] font-bold tabular-nums"
                          >
                            {formatK(scMetrics.contributionProfit)}
                          </span>
                        </div>
                        <div
                          style={{ color: pal.inkDim, fontFamily: pal.fontMono }}
                          className="mt-1 flex items-center justify-between text-[10.5px]"
                        >
                          <span>
                            {sc.discountPct}% off · £{sc.freeShipFloor} ship · {sc.mediaMult.toFixed(1)}×
                          </span>
                          <span>{sc.author}</span>
                        </div>
                        <div
                          style={{ fontFamily: pal.fontMono }}
                          className="mt-2 flex items-center gap-2 text-[10.5px]"
                        >
                          <button
                            type="button"
                            onClick={() => {
                              applyPreset(sc.name, sc);
                            }}
                            style={{
                              border: `1px solid ${pal.borderStrong}`,
                              color: pal.ink,
                            }}
                            className="px-2 py-0.5 uppercase hover:opacity-80"
                          >
                            Load sliders
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setCompareScenarioId(sc.id);
                            }}
                            style={{
                              backgroundColor: isBaseline ? pal.accentSoft : "transparent",
                              color: isBaseline ? pal.accent : pal.inkMuted,
                            }}
                            className="px-2 py-0.5 uppercase"
                          >
                            {isBaseline ? "● Comparing" : "Compare vs."}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Save new scenario input */}
                <div
                  style={{ borderTop: `1px solid ${pal.border}` }}
                  className="mt-3 pt-3"
                >
                  {persona.canEditApp ? (
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        value={scenarioDraftName}
                        onChange={(e) => {
                          setScenarioDraftName(e.target.value);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            handleSaveCurrentScenario();
                          }
                        }}
                        placeholder="Name current sliders…"
                        style={{
                          backgroundColor: pal.bg,
                          border: `1px solid ${pal.border}`,
                          color: pal.ink,
                          fontFamily: pal.fontMono,
                        }}
                        className="min-w-0 flex-1 px-2.5 py-1.5 text-[11.5px] outline-none"
                      />
                      <button
                        type="button"
                        onClick={handleSaveCurrentScenario}
                        style={{
                          backgroundColor: pal.accent,
                          color: "#ffffff",
                          fontFamily: pal.fontMono,
                        }}
                        className="shrink-0 px-3 py-1.5 text-[11px] font-bold uppercase"
                      >
                        Save
                      </button>
                    </div>
                  ) : (
                    <p
                      style={{ color: pal.warn, fontFamily: pal.fontMono }}
                      className="text-[11px]"
                    >
                      VIEWER MODE: Sliders work locally, but saving to shared bfcm_scenarios requires Editor access.
                    </p>
                  )}
                </div>
              </section>
            </div>

            {/* RIGHT 8 COLS: Bespoke SVG Charts, P&L Breakdown, Python Monte Carlo, SKU Cover */}
            <div className="space-y-4 lg:col-span-8">
              {/* Custom SVG Chart 1: Demand Elasticity & Contribution Curve */}
              <section
                style={{
                  backgroundColor: pal.panel,
                  border: `1px solid ${pal.border}`,
                }}
                className="p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span
                      style={{ color: pal.inkDim, fontFamily: pal.fontMono }}
                      className="text-[11px] font-bold tracking-[0.12em] uppercase"
                    >
                      03 // DISCOUNT ELASTICITY &amp; PROFIT FRONTIER (0%–45%)
                    </span>
                    <p style={{ color: pal.inkMuted }} className="mt-0.5 text-[12px]">
                      Live sweep holding shipping (£{freeShipFloor}), media ({mediaMult.toFixed(1)}×), and bundles ({bundleAttachPct}%) constant.
                    </p>
                  </div>
                  <div
                    style={{ fontFamily: pal.fontMono }}
                    className="flex items-center gap-4 text-[11px]"
                  >
                    <span className="flex items-center gap-1.5">
                      <span
                        style={{ backgroundColor: pal.revLine }}
                        className="inline-block h-0.5 w-3"
                      />
                      <span style={{ color: pal.inkMuted }}>Net Revenue</span>
                    </span>
                    <span className="flex items-center gap-1.5">
                      <span
                        style={{ backgroundColor: pal.accent }}
                        className="inline-block h-2 w-2"
                      />
                      <span style={{ color: pal.ink }}>Contribution Profit</span>
                    </span>
                  </div>
                </div>

                <div className="mt-3 overflow-x-auto">
                  <svg
                    viewBox={`0 0 ${String(chartW)} ${String(chartH)}`}
                    className="h-auto w-full"
                    role="img"
                    aria-label="BFCM discount elasticity and contribution profit curve"
                  >
                    <defs>
                      <linearGradient id={profitFillId} x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor={pal.accent} stopOpacity="0.28" />
                        <stop offset="100%" stopColor={pal.accent} stopOpacity="0.02" />
                      </linearGradient>
                    </defs>

                    {/* Horizontal grid lines */}
                    {[0, 0.25, 0.5, 0.75, 1].map((frac) => {
                      const val = maxY * 1.08 * frac;
                      const y = toY(val);
                      return (
                        <g key={frac}>
                          <line
                            x1={padL}
                            y1={y}
                            x2={chartW - padR}
                            y2={y}
                            stroke={pal.gridLine}
                            strokeWidth="1"
                          />
                          <text
                            x={padL - 6}
                            y={y + 3}
                            textAnchor="end"
                            fill={pal.inkDim}
                            fontSize="9.5"
                            fontFamily={pal.fontMono}
                          >
                            {formatK(val)}
                          </text>
                        </g>
                      );
                    })}

                    {/* X-axis ticks */}
                    {[0, 10, 20, 30, 40, 45].map((tick) => (
                      <text
                        key={tick}
                        x={toX(tick)}
                        y={chartH - 6}
                        textAnchor="middle"
                        fill={pal.inkDim}
                        fontSize="9.5"
                        fontFamily={pal.fontMono}
                      >
                        {tick}%
                      </text>
                    ))}

                    {/* Profit area fill */}
                    <path d={profitAreaPath} fill={`url(#${profitFillId})`} />

                    {/* Net Revenue dashed line */}
                    <path
                      d={revPath}
                      fill="none"
                      stroke={pal.revLine}
                      strokeWidth="1.5"
                      strokeDasharray="4 3"
                    />

                    {/* Contribution Profit main curve */}
                    <path
                      d={profitPath}
                      fill="none"
                      stroke={pal.accent}
                      strokeWidth="2.5"
                    />

                    {/* Optimal sweet-spot dot */}
                    <circle
                      cx={toX(bestPoint.pct)}
                      cy={toY(bestPoint.profit)}
                      r="4"
                      fill={pal.good}
                      stroke={pal.bg}
                      strokeWidth="1.5"
                    />
                    <text
                      x={Math.min(chartW - 72, Math.max(padL + 4, toX(bestPoint.pct) + 6))}
                      y={Math.max(padT + 10, toY(bestPoint.profit) - 8)}
                      fill={pal.good}
                      fontSize="9.5"
                      fontWeight="700"
                      fontFamily={pal.fontMono}
                    >
                      PEAK {bestPoint.pct}% ({formatK(bestPoint.profit)})
                    </text>

                    {/* Active slider vertical crosshair */}
                    <line
                      x1={toX(discountPct)}
                      y1={padT}
                      x2={toX(discountPct)}
                      y2={padT + innerH}
                      stroke={pal.ink}
                      strokeWidth="1"
                      strokeDasharray="2 2"
                    />
                    <circle
                      cx={toX(discountPct)}
                      cy={toY(sim.contributionProfit)}
                      r="5.5"
                      fill={pal.accent}
                      stroke={pal.ink}
                      strokeWidth="2"
                    />
                  </svg>
                </div>
              </section>

              {/* Middle Split: P&L Bridge + Python Monte Carlo */}
              <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
                {/* P&L Bridge */}
                <section
                  style={{
                    backgroundColor: pal.panel,
                    border: `1px solid ${pal.border}`,
                  }}
                  className="p-4"
                >
                  <div className="flex items-center justify-between">
                    <span
                      style={{ color: pal.inkDim, fontFamily: pal.fontMono }}
                      className="text-[11px] font-bold tracking-[0.12em] uppercase"
                    >
                      04 // P&amp;L BRIDGE VS. {compareScenario?.name.toUpperCase()}
                    </span>
                  </div>

                  <div className="mt-3 space-y-2.5">
                    {pnlRows.map((row) => {
                      const delta = row.simVal - row.baseVal;
                      const widthPct = Math.min(
                        100,
                        Math.round((Math.abs(row.simVal) / Math.max(1, sim.grossSales)) * 100),
                      );
                      const deltaGood = delta >= 0;
                      return (
                        <div key={row.label}>
                          <div
                            style={{ fontFamily: pal.fontMono }}
                            className="flex items-center justify-between text-[11.5px]"
                          >
                            <span style={{ color: pal.inkMuted }}>{row.label}</span>
                            <div className="flex items-center gap-2.5 tabular-nums">
                              <span style={{ color: pal.ink }} className="font-semibold">
                                {formatK(row.simVal)}
                              </span>
                              <span
                                style={{
                                  color: deltaGood ? pal.good : pal.bad,
                                }}
                                className="w-16 text-right text-[10.5px]"
                              >
                                {formatDeltaK(delta)}
                              </span>
                            </div>
                          </div>
                          <div
                            style={{ backgroundColor: pal.raised }}
                            className="mt-1 h-1.5 w-full overflow-hidden"
                          >
                            <div
                              style={{
                                width: `${String(widthPct)}%`,
                                backgroundColor: row.isCost ? pal.revLine : pal.accent,
                              }}
                              className="h-full transition-all"
                            />
                          </div>
                        </div>
                      );
                    })}

                    <div
                      style={{
                        borderTop: `1px solid ${pal.borderStrong}`,
                        fontFamily: pal.fontMono,
                      }}
                      className="mt-3 flex items-center justify-between pt-2.5 text-[12.5px] font-bold tabular-nums"
                    >
                      <span>NET CONTRIBUTION</span>
                      <div className="flex items-center gap-2.5">
                        <span>{formatK(sim.contributionProfit)}</span>
                        <span
                          style={{
                            color: profitDelta >= 0 ? pal.good : pal.bad,
                          }}
                          className="w-16 text-right text-[11px]"
                        >
                          {formatDeltaK(profitDelta)}
                        </span>
                      </div>
                    </div>
                  </div>
                </section>

                {/* On-Demand Python Monte Carlo Panel */}
                <section
                  style={{
                    backgroundColor: pal.panel,
                    border: `1px solid ${pal.border}`,
                  }}
                  className="flex flex-col justify-between p-4"
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span
                        style={{ color: pal.inkDim, fontFamily: pal.fontMono }}
                        className="text-[11px] font-bold tracking-[0.12em] uppercase"
                      >
                        05 // MONTE CARLO (PYTHON)
                      </span>
                      <span
                        style={{
                          backgroundColor: pal.warnSoft,
                          color: pal.warn,
                          fontFamily: pal.fontMono,
                        }}
                        className="px-1.5 py-0.5 text-[10px] font-semibold uppercase"
                      >
                        ANALYSIS · NUMPY
                      </span>
                    </div>
                    <p style={{ color: pal.inkMuted }} className="mt-1 text-[12px]">
                      Runs <code style={{ fontFamily: pal.fontMono }}>functions/simulate_bfcm.py</code> in an isolated Python container to model CPA &amp; conversion uncertainty.
                    </p>
                  </div>

                  {mcResult !== null ? (
                    <div className="mt-3 space-y-2.5">
                      <div className="flex h-24 items-end gap-1 pt-2">
                        {mcResult.bins.map((bin, idx) => {
                          const hPct = Math.max(8, Math.round((bin.count / maxBinCount) * 100));
                          const beats = bin.profit >= baseline.contributionProfit;
                          return (
                            <div
                              key={`${bin.label}_${String(idx)}`}
                              title={`${bin.label}: ${String(bin.count)} trials`}
                              style={{
                                height: `${String(hPct)}%`,
                                backgroundColor: beats ? pal.good : pal.bad,
                                opacity: idx === 7 ? 1 : 0.72,
                              }}
                              className="flex-1 transition-all"
                            />
                          );
                        })}
                      </div>
                      <div
                        style={{ fontFamily: pal.fontMono }}
                        className="grid grid-cols-3 gap-2 text-center text-[11px] tabular-nums"
                      >
                        <div style={{ backgroundColor: pal.raised }} className="p-1.5">
                          <div style={{ color: pal.inkDim }} className="text-[9.5px]">P10 DOWNSIDE</div>
                          <div className="font-bold">{formatK(mcResult.p10)}</div>
                        </div>
                        <div
                          style={{
                            backgroundColor: pal.raised,
                            border: `1px solid ${pal.accent}`,
                          }}
                          className="p-1.5"
                        >
                          <div style={{ color: pal.accent }} className="text-[9.5px]">P50 MEDIAN</div>
                          <div className="font-bold">{formatK(mcResult.p50)}</div>
                        </div>
                        <div style={{ backgroundColor: pal.raised }} className="p-1.5">
                          <div style={{ color: pal.inkDim }} className="text-[9.5px]">P90 UPSIDE</div>
                          <div className="font-bold">{formatK(mcResult.p90)}</div>
                        </div>
                      </div>
                      <div
                        style={{ color: pal.inkMuted, fontFamily: pal.fontMono }}
                        className="flex items-center justify-between text-[10.5px]"
                      >
                        <span>
                          P(beat baseline): <strong style={{ color: pal.good }}>{mcResult.beat2025Pct}%</strong>
                        </span>
                        <span>{mcResult.ranAt}</span>
                      </div>
                    </div>
                  ) : (
                    <div
                      style={{
                        border: `1px dashed ${pal.borderStrong}`,
                        backgroundColor: pal.bg,
                        color: pal.inkDim,
                        fontFamily: pal.fontMono,
                      }}
                      className="my-3 flex h-28 flex-col items-center justify-center px-3 text-center text-[11px]"
                    >
                      <span>Sliders changed — click below to run 10,000 trials in Python.</span>
                    </div>
                  )}

                  <button
                    type="button"
                    disabled={mcRunning}
                    onClick={handleRunMonteCarlo}
                    style={{
                      backgroundColor: pal.raised,
                      border: `1px solid ${pal.accent}`,
                      color: pal.accent,
                      fontFamily: pal.fontMono,
                    }}
                    className="mt-2 w-full py-2 text-[11px] font-bold tracking-wider uppercase transition-opacity hover:opacity-85 disabled:opacity-50"
                  >
                    {mcRunning ? "RUNNING PYTHON CONTAINER…" : "RUN 10,000-TRIAL MONTE CARLO"}
                  </button>
                </section>
              </div>

              {/* Bottom Strip: SKU Stockout Telemetry */}
              <section
                style={{
                  backgroundColor: pal.panel,
                  border: `1px solid ${pal.border}`,
                }}
                className="p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span
                    style={{ color: pal.inkDim, fontFamily: pal.fontMono }}
                    className="text-[11px] font-bold tracking-[0.12em] uppercase"
                  >
                    06 // WAREHOUSE STOCKOUT RADAR (6 HERO SKUS)
                  </span>
                  <span
                    style={{
                      color: stockoutCount > 0 ? pal.bad : pal.good,
                      fontFamily: pal.fontMono,
                    }}
                    className="text-[11px] font-semibold"
                  >
                    {stockoutCount > 0
                      ? `⚠ ${String(stockoutCount)} SKU${stockoutCount === 1 ? "" : "S"} OVER 100% ALLOCATION`
                      : "✓ ALL SKUS WITHIN INVENTORY COVER"}
                  </span>
                </div>

                <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
                  {skuForecasts.map((item) => {
                    const isOut = item.sellThroughPct >= 100;
                    const isLow = item.sellThroughPct >= 82 && !isOut;
                    const barColor = isOut ? pal.bad : isLow ? pal.warn : pal.good;
                    return (
                      <div
                        key={item.sku}
                        style={{
                          backgroundColor: pal.raised,
                          border: `1px solid ${isOut ? pal.bad : pal.border}`,
                        }}
                        className="p-2.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate text-[12px] font-semibold">{item.name}</span>
                          <span
                            style={{
                              color: barColor,
                              fontFamily: pal.fontMono,
                            }}
                            className="shrink-0 text-[10.5px] font-bold tabular-nums"
                          >
                            {isOut ? "STOCKOUT" : `${String(item.sellThroughPct)}%`}
                          </span>
                        </div>
                        <div
                          style={{ backgroundColor: pal.bg }}
                          className="mt-1.5 h-1.5 w-full overflow-hidden"
                        >
                          <div
                            style={{
                              width: `${String(Math.min(100, item.sellThroughPct))}%`,
                              backgroundColor: barColor,
                            }}
                            className="h-full transition-all"
                          />
                        </div>
                        <div
                          style={{ color: pal.inkDim, fontFamily: pal.fontMono }}
                          className="mt-1.5 flex items-center justify-between text-[10px] tabular-nums"
                        >
                          <span>{item.sku}</span>
                          <span>
                            {item.projectedUnits.toLocaleString("en-GB")} / {item.scaledStock.toLocaleString("en-GB")} units
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
