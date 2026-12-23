# be8-ai-products

A bilingual (English / Thai) catalog of Beryl8 AI solutions, built with Next.js (App Router) and Tailwind CSS.

## Develop

```bash
npm install
npm run dev
```

Open http://localhost:3000. It redirects to `/en` or `/th` based on your browser language.

Set `CALC_INTERNAL=1` for `npm run dev` or `npm run build` to use the calculator's local view. Local use only; leave it unset everywhere else.

## Editing products

All product content lives in `lib/products.ts`. Each product has `en` and `th` text for its category, tagline, description and features. UI labels are in `lib/i18n.ts`.

## Pricing

Prices are worked out on the server; the browser gets finished sell prices only.

| File | Runs on | Holds |
| --- | --- | --- |
| `lib/estimate.ts` | browser and server | product inputs and list prices, share links, rounding, types of the server's answer |
| `lib/pricing.ts` | server | price tables, formulas, totals |
| `lib/quote.ts` | server | the calculator's answer: picks each field that is sent |
| `app/[lang]/insight8/pricing-model.ts`, `app/[lang]/meet8/content.ts` | server | plan prices of those pages |

- The calculator page posts its share-link text to `/<lang>/calculator/estimate` (`{ "e": "<link>" }`) after each edit and shows the answer. A malformed body or one over 64 KB gets a 400. Estimates are not logged.
- Server files start with `import "server-only"`: importing one from a client component fails `next build`. Plain Node needs `--import ./scripts/server-only-hook.mjs` to load them; `npm test` passes it.
- The local view needs `CALC_INTERNAL=1` both when the app is built and when it runs; a request alone cannot turn it on.
- After a build, `node scripts/check-client-data.mjs` checks every file a browser can download, and sample answers.
- `lib/sell-snapshot.json` holds every displayed price. Rewrite it only for an intended price change: `node --import ./scripts/server-only-hook.mjs lib/sell-snapshot.write.ts`.
