#!/usr/bin/env node
// Offline checks for the deployment package. No network, no docker, no npm.
//   node tests/offline-checks.mjs <path-to-clean-upstream-checkout>
// The upstream checkout is only cloned (read-only); everything runs in a temp dir.
import {execFileSync} from 'node:child_process';
import {existsSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';

const pkg = join(dirname(fileURLToPath(import.meta.url)), '..');
const upstream = process.argv[2];
const PINNED = '2d592371d971271e37f6ac0df76f5f8ad3b72d1f';
let failures = 0;

function check(name, condition, detail = '') {
  console.log(`${condition ? '  ok  ' : '  FAIL'} ${name}${condition ? '' : ' :: ' + detail}`);
  if (!condition) failures++;
}
const run = (cmd, args, cwd) =>
  execFileSync(cmd, args, {cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe']});
const read = (...p) => readFileSync(join(...p), 'utf8');

// ---- 1. patch applies to the pinned upstream commit --------------------------
const tree = mkdtempSync(join(tmpdir(), 'sm-tree-'));
run('git', ['clone', '-q', '--no-hardlinks', upstream, tree]);
check('upstream checkout is the pinned commit', run('git', ['rev-parse', 'HEAD'], tree).trim() === PINNED);
check('upstream checkout is clean', run('git', ['status', '--porcelain'], tree) === '');
const patches = readdirSync(join(pkg, 'patches')).filter(f => f.endsWith('.patch')).sort();
for (const patch of patches) {
  run('git', ['apply', '--check', join(pkg, 'patches', patch)], tree);
  run('git', ['apply', join(pkg, 'patches', patch)], tree);
}
check(`patches apply cleanly (${patches.join(', ')})`, true);
const numstat = run('git', ['diff', '--numstat'], tree).trim().split('\n').map(l => l.split('\t'));
const removed = numstat.reduce((n, [, del]) => n + Number(del), 0);
check('patch removes at most 4 upstream lines (additive)', removed <= 4, `removed=${removed}`);
check('Dockerfile pins the same commit', read(pkg, 'Dockerfile').split(PINNED).length - 1 >= 2);

// ---- 2. store structure ------------------------------------------------------
const expectedUrls = {
  playstation: 'https://direct.playstation.com/en-us/buy-consoles/playstation5-pro-console',
  gamestop: 'https://www.gamestop.com/consoles-hardware/playstation-5/consoles/products/sony-playstation-5-pro-console-2tb/416188.html',
  bestbuy: 'https://www.bestbuy.com/product/sony-playstation-5-pro-console-2tb/6601524',
  amazon: 'https://www.amazon.com/dp/B0FTMY4YZ2',
  target: 'https://www.target.com/p/-/A-93620188',
  walmart: 'https://www.walmart.com/ip/Sony-PlayStation-5-Pro-Console-PS5-Pro/18235967161',
};
const enabled = new Set(['playstation', 'gamestop']);
for (const [store, url] of Object.entries(expectedUrls)) {
  const src = read(tree, 'src/store/model', `${store}.ts`);
  const blocks = [...src.matchAll(/\{\n((?:(?!\n    \},?\n)[\s\S])*?series: 'sonyps5pro'[\s\S]*?)\n    \}/g)].map(m => m[1]);
  check(`${store}: exactly one sonyps5pro link`, blocks.length === 1, `found ${blocks.length}`);
  const block = blocks[0] ?? '';
  check(`${store}: exact expected URL`, block.includes(`url: '${url}'`));
  check(`${store}: brand sony / model ps5 pro`, block.includes("brand: 'sony'") && block.includes("model: 'ps5 pro'"));
  check(`${store}: no cartUrl`, !block.includes('cartUrl'));
  if (enabled.has(store)) {
    check(`${store}: strictOffer set, not disabled`, block.includes('strictOffer:') && !block.includes('disabledReason'));
  } else {
    check(`${store}: disabledReason set, no strictOffer`, block.includes('disabledReason:') && !block.includes('strictOffer'));
    check(`${store}: reason says unverified`, /unverified:/.test(block));
  }
}
const gsBlock = read(tree, 'src/store/model/gamestop.ts');
check('gamestop selects offer SKU 416188, GameStop seller, explicit NewCondition, MSRP cap',
  /strictOffer: \{\s*offerSku: '416188',\s*priceCap: 899\.99,\s*requireNew: true,\s*seller: 'GameStop',\s*\}/.test(gsBlock), 'strictOffer block changed');
const psBlock = read(tree, 'src/store/model/playstation.ts');
check('playstation uses the Sony microdata extractor with SKU 1000050805 and MSRP cap',
  /strictOffer: \{\s*format: 'sony-direct',\s*priceCap: 899\.99,\s*sku: '1000050805',?\s*\}/.test(psBlock), 'strictOffer block changed');
check('amazon (captchaDeterrent store) link is disabled', /captchaDeterrent/.test(read(tree, 'src/store/model/amazon.ts')) && /disabledReason/.test(read(tree, 'src/store/model/amazon.ts')));

// ---- 3. lookup guards --------------------------------------------------------
const lookup = read(tree, 'src/store/lookup.ts');
check('captcha deterrent skipped for strictOffer links', lookup.includes('if (store.captchaDeterrent && !link.strictOffer)'));
check('disabled links are never fetched', lookup.includes('filterStoreLink(link) && !link.disabledReason'));
check('Cloudflare wait loop skipped for strictOffer links', lookup.includes('statusCode === 503 && !link.strictOffer'));
check('strictOffer links skip label scraping (strict result decides)', lookup.includes('if (strict ? strict.ok : await isItemInStock(store, page, link))'));
check('strict challenge page reports a backoff status (403) and never alerts',
  lookup.includes('const STRICT_CHALLENGE_STATUS = 403;') && /if \(strict\?\.challenge\) \{[\s\S]*?return STRICT_CHALLENGE_STATUS;/.test(lookup));
const strictPage = read(tree, 'src/store/strict-page.ts');
check('exact-URL redirect guard present', strictPage.includes('redirected away from the exact product URL'));
check('hard price cap applied after configured ceiling', read(tree, 'src/store/strict-offer.ts').includes('Math.min(maxPrice, priceCap)'));
check('no CAPTCHA solver, proxy or stealth code added by the patch',
  !/2captcha|anticaptcha|puppeteer-extra-plugin-stealth|proxy-chain|addExtra/i.test(read(pkg, 'patches/0001-ps5-pro-strict-monitor.patch')));
check('no captcha handler, proxy or stealth configured by package', !/CAPTCHA_HANDLER|PROXY|STEALTH|CAPTCHA/i.test(read(pkg, 'compose.yaml')));
const patchText = read(pkg, 'patches/0001-ps5-pro-strict-monitor.patch');
const longest = Math.max(...patchText.split('\n').map(l => l.length));
check('patch carries no retailer HTML dump (no line over 400 chars, under 120 KB)', longest <= 400 && patchText.length < 120_000, `longest=${longest} size=${patchText.length}`);
check('fixtures are original snippets, not copied retailer pages', !/<script[^>]+src="https?:/i.test(patchText) && !/media\.gamestop\.com|gtm\.js|googletagmanager/i.test(patchText));

// ---- 4. compose / Dockerfile static checks (subset YAML parser) -------------
function parseYaml(text) {
  const root = {};
  const stack = [{indent: -1, node: root}];
  for (const raw of text.split('\n')) {
    const line = raw.replace(/\s+#.*$/, '').replace(/^#.*$/, '');
    if (!line.trim()) continue;
    const indent = line.search(/\S/);
    while (stack[stack.length - 1].indent >= indent) stack.pop();
    const parent = stack[stack.length - 1].node;
    const body = line.trim();
    const scalar = v => (/^".*"$/.test(v) ? v.slice(1, -1) : v);
    if (body.startsWith('- ')) {
      parent.push(scalar(body.slice(2).trim()));
    } else {
      const i = body.indexOf(':');
      const key = body.slice(0, i);
      const value = body.slice(i + 1).trim();
      if (value === '') {
        const nextIsList = text.split('\n').slice(text.split('\n').indexOf(raw) + 1).find(l => l.trim() && !l.trim().startsWith('#'))?.trim().startsWith('- ');
        parent[key] = nextIsList ? [] : {};
        stack.push({indent, node: parent[key]});
      } else {
        parent[key] = scalar(value);
      }
    }
  }
  return root;
}
const composeText = read(pkg, 'compose.yaml');
const compose = parseYaml(composeText);
const svc = compose.services?.streetmerchant ?? {};
const env = svc.environment ?? {};
check('stack name is lowercase streetmerchant', compose.name === 'streetmerchant');
check('image is streetmerchant:latest, never pulled', svc.image === 'streetmerchant:latest' && svc.pull_policy === 'never');
check('restart unless-stopped', svc.restart === 'unless-stopped');
check('no ports / expose / network_mode host', !('ports' in svc) && !('expose' in svc) && svc.network_mode === undefined);
check('WEB_PORT is not set', !('WEB_PORT' in env) && !/WEB_PORT\s*:/.test(composeText));
check('DISCORD_WEB_HOOK mapped from operator env', env.DISCORD_WEB_HOOK === '${DISCORD_WEB_HOOK}');
check('AUTO_ADD_TO_CART=false, OPEN_BROWSER=false', env.AUTO_ADD_TO_CART === 'false' && env.OPEN_BROWSER === 'false');
check('series pinned to sonyps5pro with 899.99 ceiling', env.SHOW_ONLY_SERIES === 'sonyps5pro' && env.MAX_PRICE_SERIES_SONYPS5PRO === '899.99');
check('LOOKUP_THREADS=1', env.LOOKUP_THREADS === '1');
check('no build: key in deployed compose.yaml', !('build' in svc));
check('compose has no webhook URL / secret literal', !/discord(app)?\.com\/api\/webhooks|[A-Za-z0-9_-]{24}\.[A-Za-z0-9_-]{6}\.[A-Za-z0-9_-]{27}/.test(composeText));
check('resource limits present', svc.mem_limit === '1g' && svc.cpus === '1.0' && svc.pids_limit === '512');
const walk = d => readdirSync(d).flatMap(f => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
const secretish = walk(pkg).filter(f => /discord(app)?\.com\/api\/webhooks\/\d+/.test(readFileSync(f, 'utf8')));
check('no real webhook URL anywhere in package', secretish.length === 0, secretish.join(','));

// ---- 4b. CI workflow is opt-in, scoped, secret-free, no publishing ------------
const wf = read(pkg, 'ci/ps5-pro-image.yml');
const wfCode = wf.split('\n').filter(l => !l.trim().startsWith('#')).join('\n');
check('workflow: triggers are push (single branch, bundle paths) and workflow_dispatch only',
  /^on:\n  push:\n    branches: \[ps5-pro-ci\]\n    paths:\n      - deploy\/ps5-pro\/\*\*\n      - \.github\/workflows\/ps5-pro-image\.yml\n  workflow_dispatch:\n/m.test(wfCode));
check('workflow: no pull_request, schedule or *_target triggers', !/pull_request|schedule:|workflow_run|_target/.test(wfCode));
check('workflow: read-only permissions', /^permissions:\n  contents: read\n/m.test(wfCode) && !/(write|packages|id-token)/.test(wfCode));
check('workflow: no secrets, registry login or push', !/secrets\.|docker login|--push|docker push|push: true|GITHUB_TOKEN|packages: write|ghcr\.io|upload-artifact/i.test(wfCode));
check('workflow: only runs in the fork', (wfCode.match(/if: github\.repository == 'hostyhost\/streetmerchant'/g) ?? []).length === 2);
check('workflow: every action pinned to a full commit SHA', [...wfCode.matchAll(/uses: (\S+)/g)].every(m => /@[0-9a-f]{40}$/.test(m[1])) && /uses:/.test(wfCode));
check('workflow: pinned upstream commit matches Dockerfile', wfCode.includes(`UPSTREAM_COMMIT: ${PINNED}`));
check('workflow: image jobs have no network during smoke/run', (wfCode.match(/--network none/g) ?? []).length >= 2);
check('workflow: matrix has the upstream pin and a supported candidate', wfCode.includes('node:16.18.0-alpine3.16') && /node:22-alpine3\.\d+/.test(wfCode));
const staged = join(pkg, '../../.github/workflows/ps5-pro-image.yml');
if (existsSync(staged)) check('staged workflow is identical to ci/ps5-pro-image.yml', readFileSync(staged, 'utf8') === wf);

// ---- 5. evaluate upstream env parsing against the compose values ------------
const cfg = read(tree, 'src/config.ts');
const helpers = cfg.slice(cfg.indexOf('function envOrArray'), cfg.indexOf('function loadProxyList'));
const helperFile = join(tree, 'env-helpers.ts');
writeFileSync(helperFile, helpers);
const helperJs = run('node', [join(pkg, 'tests/strip-types.mjs'), helperFile], tree);
Object.assign(process.env, env);
const lib = new Function(`${helperJs}\nreturn {envOrArray, envOrBoolean, envOrNumber, envOrNumberMin, envOrNumberMax};`)();
const P = process.env;
const sleep = {min: lib.envOrNumberMin(P.PAGE_SLEEP_MIN, P.PAGE_SLEEP_MAX, 5000), max: lib.envOrNumberMax(P.PAGE_SLEEP_MIN, P.PAGE_SLEEP_MAX, 10000)};
check('default page sleep resolves to 600000-900000 ms', sleep.min === 600000 && sleep.max === 900000, JSON.stringify(sleep));
const stores = lib.envOrArray(P.STORES, ['amazon', 'bestbuy']).map(entry => {
  const [name, a, b] = entry.match(/[^:]+/g);
  return {name, min: lib.envOrNumberMin(a, b, sleep.min), max: lib.envOrNumberMax(a, b, sleep.max)};
});
check('STORES parses to the six store names', stores.map(s => s.name).sort().join() === Object.keys(expectedUrls).sort().join(), JSON.stringify(stores));
check('playstation/gamestop interval 10-15 min', stores.filter(s => enabled.has(s.name)).every(s => s.min === 600000 && s.max === 900000));
check('other four timers are 60 min', stores.filter(s => !enabled.has(s.name)).every(s => s.min === 3600000 && s.max === 3600000));
check('backoff 5 min .. 60 min', lib.envOrNumberMin(P.PAGE_BACKOFF_MIN, P.PAGE_BACKOFF_MAX, 10000) === 300000 && lib.envOrNumberMax(P.PAGE_BACKOFF_MIN, P.PAGE_BACKOFF_MAX, 3600000) === 3600000);
check('booleans parse false', lib.envOrBoolean(P.AUTO_ADD_TO_CART, true) === false && lib.envOrBoolean(P.OPEN_BROWSER) === false && lib.envOrBoolean(P.SCREENSHOT) === false);
check('max price parses to 899.99', lib.envOrNumber(P.MAX_PRICE_SERIES_SONYPS5PRO) === 899.99);
check('webhook list empty when operator var unset', lib.envOrArray('' ).length === 0);

console.log(failures ? `\n${failures} check(s) FAILED` : '\nall offline checks passed');
process.exit(failures ? 1 : 0);
