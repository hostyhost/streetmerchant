# streetmerchant — PS5 Pro 2 TB monitor (alert-only; nothing deployed)

Upstream [jef/streetmerchant](https://github.com/jef/streetmerchant) pinned at
`2d592371d971271e37f6ac0df76f5f8ad3b72d1f` (v3.12.0, 2026-04-08), fetched inside the
image build and patched with `patches/0001-ps5-pro-strict-monitor.patch`. Alerts go to
Discord via webhook only. **No production deployment is authorised by this bundle.**
A public fork (`hostyhost/streetmerchant`) may host this bundle for off-Debian CI only;
the bundle itself stays portable (it works from any directory with a Docker daemon).

## Layout (exact staging into the fork)

```
<fork root>/
├── .github/workflows/ps5-pro-image.yml   ← byte-identical copy of ci/ps5-pro-image.yml
└── deploy/ps5-pro/                       ← this bundle, as is
    ├── .dockerignore  Dockerfile  README.md  compose.yaml  compose.build.yaml
    ├── ci/ps5-pro-image.yml              (source of the workflow above)
    ├── patches/0001-ps5-pro-strict-monitor.patch
    └── tests/  offline-checks.mjs  run-all.sh  run-real.sh  ci-smoke.cjs  strip-types.mjs
```

Staging (not run; **never on `main`**, see "Fork prerequisites"):

```sh
git switch -c ps5-pro-ci                        # in the fork checkout, branched from the fork's main
mkdir -p deploy .github/workflows
cp -R <this bundle> deploy/ps5-pro
cp deploy/ps5-pro/ci/ps5-pro-image.yml .github/workflows/ps5-pro-image.yml
sh deploy/ps5-pro/tests/run-all.sh <clean checkout of upstream 2d59237…>   # also asserts the two workflow copies match
git add deploy .github/workflows/ps5-pro-image.yml   # review, then commit and push the branch yourself
```

| File | Purpose |
|---|---|
| `compose.yaml` | Deployable definition (stack `streetmerchant`, image `streetmerchant:latest`, never pulled) |
| `compose.build.yaml` | Build-only override: `docker compose -f compose.yaml -f compose.build.yaml build` |
| `Dockerfile` | Fetch pinned upstream → `git apply` patch → upstream build → unit tests → runtime image |
| `patches/0001-…patch` | The whole source change: 18 files, +1777/−4 (about 1.05k of it tests and fixtures) |
| `ci/ps5-pro-image.yml` | Opt-in GitHub Actions workflow (below) |
| `tests/` | Offline checks, genuine-toolchain runner, in-image browser smoke test |

## Store state

| Store | State | Basis |
|---|---|---|
| PlayStation Direct | **Enabled**, strict, microdata extractor | Exact URL; Product sku `1000050805` |
| GameStop | **Enabled**, strict, JSON-LD | Exact URL; Offer sku `416188`, seller GameStop, explicit NewCondition |
| Best Buy, Amazon, Target, Walmart | **Disabled / unverified** | Exact URL kept, never fetched, logged at startup (`link DISABLED, never fetched: unverified: …`) |

## Alert rule

Alert only if **all** hold, else nothing is sent and the reason is logged:

- the browser is still on the exact configured URL (trailing slash and query ignored);
- one unambiguous product/offer pair, per retailer below;
- currency `USD`; price a plain decimal `> 0` (`899.99`; `$899.99`, `1,299`, ranges, `0`, NaN, missing all fail);
- availability exactly schema.org `InStock` (not `OnlineOnly`, `InStoreOnly`, `PreOrder`, `LimitedAvailability`…);
- price ≤ `min(MAX_PRICE_SERIES_SONYPS5PRO, 899.99)`, compared in cents. The 899.99 hard cap is in the
  link definition, so raising the env var above MSRP changes nothing; lowering it works; unset/0 never alerts.

**PlayStation Direct** (`src/store/sony-direct.ts`): the page has no JSON-LD. The extractor reads exactly the
observed microdata: one top-level `Product` scope with `<meta itemprop=name|sku>`; one `Offer` scope with
`<meta itemprop=price|priceCurrency>`; one `Offer` scope with `<link itemprop=availability href>`. Both offers
must sit directly inside that Product (they carry no `itemprop="offers"`, so nesting is the only tie).
Refused: second or nested Product, an offer outside it or nested elsewhere, repeated price/currency/availability or
more than one offer carrying them, price/availability stated on the Product itself, sku ≠ `1000050805`, a name that is
not a standalone PS5 Pro (2 TB if a capacity is named), any `data-product-code` ≠ sku, availability given as `<meta>`.

**GameStop** (`src/store/strict-offer.ts`): the Product has no sku, so the extractor selects the **one Offer whose
`sku` is `416188`**. Other offers (used or alternate skus) are ignored and never substituted; two different offers
with that sku are refused. The selected offer needs seller name `GameStop`, `itemCondition` `NewCondition` (missing or
anything else fails), a `url` (if stated) equal to the product URL, and a Product `sku` (if stated) equal to `416188`.

Challenge/blocked pages: HTTP 403/429/503 trigger upstream's exponential backoff (5 min → 60 min). A 200 page with no
product data that matches common challenge markers (`Just a moment`, `/cdn-cgi/challenge-platform`, `px-captcha`,
reCAPTCHA/hCaptcha, Incapsula…) is logged at warn level and backed off the same way. No captcha handler, solver, proxy,
stealth plugin, login or add-to-cart is configured; upstream's captcha deterrent and Cloudflare wait loop are skipped
for these links.

## Pacing and limits (proposed; nothing applied to any server)

- PlayStation and GameStop: one page load each, every 10–15 min, serial (`LOOKUP_THREADS=1`), 45 s timeout,
  low-bandwidth mode. The other four stores never load a page (their 60 min timer is a no-op).
- Repeat-alert suppression `IN_STOCK_WAIT_TIME=1800` s; browser restart every 6 h.
- Container: `mem_limit 1g`, `cpus 1.0`, `pids_limit 512`, `init`, `no-new-privileges`, log rotation 3×10 MB,
  no ports, `WEB_PORT` unset (upstream's web UI has no authentication). These numbers are proposals, not measured.
- Operator input: `DISCORD_WEB_HOOK` via the stack environment at deploy time; never in a file.

## What was verified (2026-12-08, this host, Node v20.19.2, npm 10.9.3 from the official tarball with integrity checked, temp dir only)

- Patch applies cleanly to the pinned commit; genuine `tsc`, `mocha` (63 tests) and `gts lint` pass:
  `sh tests/run-real.sh <upstream checkout> [path/to/npm-cli.js]` (needs npm registry access; installs only in a temp dir).
- Offline invariants: `sh tests/run-all.sh <upstream checkout>` (no network; node + git).
- Both extractors, run on local copies of the two real out-of-stock pages (not stored here), report "priced, not in
  stock" (Sony 899, GameStop 899.99); with only the availability value flipped in memory they report in stock.
  Fixtures in `test/fixtures/` are original minimal skeletons of that shape: no retailer text, class names or assets.
- Mutation spot checks: disabling each fail-closed rule (offer scope, second/nested product, product code, sku pin,
  price cap, seller, condition, offer-sku selection, zero price, challenge flag) makes at least one test fail.
- Found and fixed on the way: the earlier `parsePrice` accepted the string `"0"` as a valid price.

## What was NOT verified

- **No Docker build, `docker compose config` or container run has happened** (no Docker on this host). The CI workflow
  below is the planned verification and has not run.
- **Node/Alpine:** the default base `node:16.18.0-alpine3.16` is upstream's pin and end-of-life (Node 16, Alpine 3.16).
  Candidate `node:22-alpine3.23` exists on Docker Hub (amd64, arm64 and others) and is supported per endoflife.date
  (Node 22 to 2027-04-30, Alpine 3.23 to 2027-11-01; Node 20 has been EOL since 2026-04-30). Whether upstream's
  puppeteer 9 drives Alpine 3.23's chromium (v149) is **untested**; keep the default until CI passes for the candidate.
  Tests here ran under Node 20 only, not 16 or 22.
- **In-stock markup has never been observed.** Only the out-of-stock state exists as evidence; in-stock behaviour assumes
  the same markup with `availability` flipped to `InStock`. Sony's availability `<link>` is server-rendered; whether the
  live page changes it, or needs sign-in/queue states, is unknown. A stale `OutOfStock` means a missed alert, not a false one.
- Challenge markers are generic; no real challenge page from either retailer was captured.
- Real page loading through Chromium (network idle, bot defences, redirects) was not exercised.

## CI workflow (opt-in, bundle-scoped)

`ci/ps5-pro-image.yml` → `.github/workflows/ps5-pro-image.yml`. Runs only in `hostyhost/streetmerchant`, on
`ubuntu-24.04` (linux/amd64 only; arm64 is neither built nor tested). Triggers: push to branch `ps5-pro-ci` touching
`deploy/ps5-pro/**` or the workflow itself, and `workflow_dispatch` (GitHub offers manual runs only for workflow files on
the default branch, so on the branch use the push trigger). `contents: read` only; no secrets, registry login, push or
artifact upload; actions pinned by SHA (`actions/checkout` v7.0.1). Jobs:

1. **offline**: fetch pinned upstream, `run-all.sh`, `run-real.sh` (runner Node).
2. **image** × `node:16.18.0-alpine3.16` and `node:22-alpine3.23` (`fail-fast: false`): `docker compose config -q` with a
   placeholder value, `docker build` (npm ci, tsc, unit tests inside), image facts (non-root `appuser`, no exposed port,
   node and chromium versions), then `tests/ci-smoke.cjs` in the built image with `--network none`: real Chromium loads
   local fixture pages and the shipped extractor decides on `page.content()`.

Passing both image jobs is what would make `node:22-alpine3.23` a verified base; then set `NODE_IMAGE` accordingly.

## Fork prerequisites (not done; do not skip)

Upstream's workflows are inherited by a fork. `release.yaml` (push to `main`) and `nightly-release.yaml` (daily cron +
dispatch) log in to ghcr.io with `GITHUB_TOKEN` and **push images**; `documentation.yaml` (push to `main`) runs `mkdocs gh-deploy --force`.
Before enabling Actions in the fork, disable those three workflows (Actions tab → workflow → Disable) and never push this
bundle to `main`. This bundle changes none of them.

## Deployment prerequisites (nothing done)

1. The Docker daemon Dockhand drives needs `streetmerchant:latest` (`pull_policy: never`; not on any registry): build on a
   Docker host with `compose.build.yaml` and `docker save | docker load` it, or build on the target.
2. Provide `DISCORD_WEB_HOOK` through the stack environment; unset → empty string, no alert can be sent.
3. Dockhand's handling of local images and stack env vars was not verified.
