import type { ReactNode } from "react";
import { SourceIcon } from "../../components/source-icon.tsx";
import bigquery from "./logos/bigquery.png";
import extensiv from "./logos/extensiv.png";
import fairing from "./logos/fairing.png";
import ga4 from "./logos/ga4.png";
import googleAds from "./logos/google_ads.png";
import googleSearchConsole from "./logos/google_search_console.png";
import googleSheets from "./logos/google_sheets.png";
import gorgias from "./logos/gorgias.png";
import impactRadius from "./logos/impact_radius.png";
import klaviyo from "./logos/klaviyo.png";
import loopReturns from "./logos/loop_returns.png";
import metaAds from "./logos/meta_ads.png";
import northbeam from "./logos/northbeam.png";
import okendo from "./logos/okendo.png";
import postscript from "./logos/postscript.png";
import rivo from "./logos/rivo.png";
import roster from "./logos/roster.png";
import shopify from "./logos/shopify.png";
import snowflake from "./logos/snowflake.png";
import tiktokAds from "./logos/tiktok_ads.png";
import veracore from "./logos/veracore.png";

// Local brand marks from the providers’ sites. No third-party requests from client workspaces.
const logos = new Map([
  ["bigquery", bigquery],
  ["extensiv", extensiv],
  ["fairing", fairing],
  ["ga4", ga4],
  ["google_ads", googleAds],
  ["google_search_console", googleSearchConsole],
  ["google_sheets", googleSheets],
  ["gorgias", gorgias],
  ["impact_radius", impactRadius],
  ["klaviyo", klaviyo],
  ["loop_returns", loopReturns],
  ["meta_ads", metaAds],
  ["northbeam", northbeam],
  ["okendo", okendo],
  ["postscript", postscript],
  ["rivo", rivo],
  ["roster", roster],
  ["shopify", shopify],
  ["snowflake", snowflake],
  ["tiktok_ads", tiktokAds],
  ["veracore", veracore],
]);

export function ConnectorLogo({ id }: { id: string }): ReactNode {
  const name = id.slice("connector:".length);
  const src = logos.get(name);
  return src !== undefined ? (
    <img alt="" src={src} className="size-7 shrink-0 rounded-chip object-contain" />
  ) : (
    <SourceIcon name={name} kind={id === "builder:pipe" ? "pipe" : "library"} />
  );
}
