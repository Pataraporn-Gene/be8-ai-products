import { useEffect, useState } from "react";
import type { Locale } from "@/lib/i18n";
import { encode, type Item, type Quote, type Settings } from "@/lib/estimate";

/** Wait after an edit before asking, so typing sends one request. */
const PAUSE = 150;
const TIMEOUT = 10_000;

type Got = { key: string; uids: string[]; answer: Quote };

/**
 * The server's prices for the estimate on screen. `got` keeps the last answer (with the items it was for) while a newer one is on its
 * way; an answer to an older estimate is dropped. `internal` asks for the staff view, which the server may refuse by leaving it out.
 */
export function useQuote(lang: Locale, items: Item[], s: Settings, internal: boolean) {
  const [got, setGot] = useState<Got | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [tries, setTries] = useState(0);
  // Currency and VAT are left at fixed values: the answer holds both currencies and VAT is added on the page.
  const body = items.length ? JSON.stringify({ e: encode({ v: 1, items, s, cur: "THB", vat: false }, { internal }), ...(internal && { internal }) }) : null;
  const uids = items.map((i) => i.uid).join();
  const key = `${uids} ${body}`;
  const first = !got;
  const answered = got?.key === key;

  useEffect(() => {
    if (!body || answered) return;
    const ctl = new AbortController();
    let timer = setTimeout(async () => {
      timer = setTimeout(() => {
        ctl.abort();
        setFailed(key);
      }, TIMEOUT);
      try {
        const res = await fetch(`/${lang}/calculator/estimate`, { method: "POST", headers: { "Content-Type": "application/json" }, body, signal: ctl.signal });
        if (!res.ok) throw new Error(String(res.status));
        const answer: Quote = await res.json();
        if (ctl.signal.aborted) return;
        setGot({ key, uids: uids.split(","), answer });
        setFailed(null);
      } catch {
        if (!ctl.signal.aborted) setFailed(key);
      } finally {
        if (!ctl.signal.aborted) clearTimeout(timer);
      }
    }, first ? 0 : PAUSE);
    return () => {
      clearTimeout(timer);
      ctl.abort();
    };
  }, [key, body, uids, lang, first, answered, tries]);

  const fresh = body === null || answered;
  return {
    got: body === null ? null : got,
    /** The figures on screen belong to the estimate on screen. */
    fresh,
    failed: !fresh && failed === key,
    retry: () => {
      setFailed(null);
      setTries((n) => n + 1);
    },
  };
}
