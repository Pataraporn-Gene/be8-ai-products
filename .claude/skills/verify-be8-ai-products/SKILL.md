---
name: verify-be8-ai-products
description: Proves be8-ai-products (bilingual Beryl8 catalog + price calculator) on a run-owned production build on a free loopback port - home and language switch, calculator figures against the server, the ten product pages at 1440 and 375, and no staff or cost data reaching the browser. Use for any QA of this repo and before claiming a change here works.
---

# verify-be8-ai-products

Run every block from the checkout root, in order. Never point it at the live site. If a hook on a shared machine refuses the build or the tests as busy, wait 2 minutes and run the same block again. Each shell call starts fresh, so every block after the first begins with `. "$HOME/.claude/reports/verify-be8-ai-products/<run>/env.sh"` (`<run>` is printed by Launch).

## Launch

No database, Redis or mail: the app has none. The only env key it reads is `CALC_INTERNAL`; the run forces it to `0` (a shell value beats any `.env*` file). No secrets are needed.

`next build` rewrites `.next/`: do not run it while another `next start` serves this checkout.

```bash
RUN=$(date +%Y%m%d-%H%M%S)-$$
OUT=$HOME/.claude/reports/verify-be8-ai-products/$RUN
mkdir -p "$OUT"
PORT=$(node -e 's=require("net").createServer().listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close()})')
printf 'export RUN=%s OUT=%s PORT=%s BASE=http://127.0.0.1:%s CALC_INTERNAL=0 NEXT_TELEMETRY_DISABLED=1\n' "$RUN" "$OUT" "$PORT" "$PORT" > "$OUT/env.sh"
. "$OUT/env.sh"
[ -d node_modules ] || npm ci
git rev-parse --short HEAD > "$OUT/commit.txt"; git status --porcelain >> "$OUT/commit.txt"
npm run build > "$OUT/build.log" 2>&1; echo "build exit $?"
echo "run $RUN"
```

Then start the server. `nohup` keeps it up after this shell call ends:

```bash
. "$HOME/.claude/reports/verify-be8-ai-products/<run>/env.sh"
nohup ./node_modules/.bin/next start -H 127.0.0.1 -p "$PORT" > "$OUT/server.log" 2>&1 &
echo $! > "$OUT/server.pid"
```

## Health check

Up, and the one you started: the only listener on the port is your PID, and it serves this build's id.

```bash
. "$HOME/.claude/reports/verify-be8-ai-products/<run>/env.sh"
for i in $(seq 30); do curl -sf -o /dev/null "$BASE/en" && break; sleep 1; done
[ "$(lsof -tiTCP:$PORT -sTCP:LISTEN)" = "$(cat "$OUT/server.pid")" ] && echo "owner ok" || echo "NOT OURS: stop here"
curl -s "$BASE/en" | grep -q "$(cat .next/BUILD_ID)" && echo "build ok" || echo "WRONG BUILD: stop here"
```

## Journeys

### 1. Server answers (curl, tests, build scan)

```bash
. "$HOME/.claude/reports/verify-be8-ai-products/<run>/env.sh"
{
for l in th-TH:/th en-US:/en fr-FR:/en; do
  got=$(curl -s -o /dev/null -w '%{http_code} %{redirect_url}' -H "Accept-Language: ${l%%:*}" "$BASE/")
  [ "$got" = "307 $BASE${l#*:}" ] && echo "PASS redirect $l" || echo "FAIL redirect $l got $got"
done
for l in en th; do for p in "" /calculator /meet8 /agent8 /voice8 /insight8 /space8 /pulse8 /collab8 /ask8 /data8 /signature8; do
  c=$(curl -s -o /dev/null -w '%{http_code}' "$BASE/$l$p"); [ "$c" = 200 ] && echo "PASS 200 /$l$p" || echo "FAIL $c /$l$p"
done; done
c=$(curl -s -o /dev/null -w '%{http_code}' -X POST "$BASE/en/calculator/estimate" -d 'nonsense'); [ "$c" = 400 ] && echo "PASS bad body 400" || echo "FAIL bad body $c"
npm test > "$OUT/test.log" 2>&1 && echo "PASS npm test (prices match lib/sell-snapshot.json)" || echo "FAIL npm test"
env -u CALC_INTERNAL node scripts/check-client-data.mjs > "$OUT/client-data.log" 2>&1 && echo "PASS no server-only data in browser files" || echo "FAIL check-client-data"
} | tee "$OUT/server-checks.txt"
```

Expected: every line `PASS`. Source of truth: `proxy.ts`, `lib/sell-snapshot.json`, the build output.

### 2-4. Home, calculator, product pages (ego-browser, desktop 1440 and mobile 375)

```bash
. "$HOME/.claude/reports/verify-be8-ai-products/<run>/env.sh"
{ printf "const BASE='%s', OUT='%s';\n" "$BASE" "$OUT"; cat .claude/skills/verify-be8-ai-products/scripts/journeys.ego.js; } | ego-browser nodejs 2>&1 | tee "$OUT/ui.txt"
```

| Journey | Does | Expected | Source of truth |
| --- | --- | --- | --- |
| home | `/en`, click TH | 11 cards (10 pages + live Connect8), Thai heading, no sideways scroll | `lib/products.ts` |
| calculator | add ASK8 and MEET8, double the first input, USD, VAT, reload the link, `?internal=1` | monthly, first year and 5 year on screen equal the server's answer for the link in the address bar; reload keeps them; no staff view | `POST /en/calculator/estimate`, `lib/calc-view.ts` |
| products | ten pages in EN and TH | each has an `h1`, no sideways scroll, no price except Voice8 (and the three sample-order prices in the Pulse8 chat mock) | `lib/site-config.ts` |

Six rows, each `PASS` or `FAIL` with reasons; also in `ui.json`. The exit code of the pipe is not the verdict: read the rows. `BLOCKED:` in a reason means the script could not drive the page (fix the skill, never weaken the check). Look at the screenshots too: the script does not judge layout.

## Evidence

`~/.claude/reports/verify-be8-ai-products/<run>/`, never in the repo: `commit.txt`, `build.log`, `server.log`, `server-checks.txt`, `test.log`, `client-data.log`, `ui.txt`, `ui.json`, `*.png`.

## Cleanup

Stops only this run's PID. There is no database to drop. Evidence and `.next/` stay.

```bash
. "$HOME/.claude/reports/verify-be8-ai-products/<run>/env.sh"
PID=$(cat "$OUT/server.pid")
[ "$(lsof -tiTCP:$PORT -sTCP:LISTEN)" = "$PID" ] && kill "$PID"
sleep 2; { lsof -tiTCP:$PORT -sTCP:LISTEN && echo "STILL LISTENING" || echo "port $PORT free"; } | tee "$OUT/cleanup.txt"
```

The UI script closes its own browser tabs. If it died first, finish the task space `verify-be8-ai-products <port>`.

## Limits

Does not prove: the live site, its Cloud Run setup or `.github/workflows/deploy.yml`; the external Connect8 site and beryl8.com links; the local staff view (`CALC_INTERNAL=1`); printing, "copy link" clipboard, plan pickers on product pages; real phones or other browsers; whether the prices are commercially right (only that they match the snapshot).

## Last proven

2026-12-24, app commit `da17fc2` (skill folder not yet committed), evidence `~/.claude/reports/verify-be8-ai-products/20261224-175620-77135/`.

- PASS: server answers (30 of 30 lines in `server-checks.txt`, 97 of 97 tests), home, calculator and products at 1440 and 375 (`ui.txt`, `ui.json`); port freed (`cleanup.txt`).
- No app bug found. Two faults in the first version of the UI script were fixed and all six UI rows rerun on the same build: wrong input and VAT selectors, and Pulse8's sample-order prices counted as Beryl8 prices.
