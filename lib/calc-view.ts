import { encode, type Saved } from "./estimate.ts";

/** Whether the calculator opens its local view. `allowed` comes from the server (CALC_INTERNAL), `search` from the page URL. */
export function localView(allowed: boolean, search: string): boolean {
  return allowed && new URLSearchParams(search).get("internal") === "1";
}

/** The page URL that carries the current estimate; `saved` is null when the estimate is empty. */
export function estimateUrl(href: string, saved: Saved | null, local: boolean): URL {
  const url = new URL(href);
  url.searchParams.delete("add");
  if (!local) url.searchParams.delete("internal");
  url.hash = saved ? encode(saved, { internal: local }) : "";
  return url;
}
