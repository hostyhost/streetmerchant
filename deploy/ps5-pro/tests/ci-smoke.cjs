'use strict';
// Runs INSIDE the built image (see ci/ps5-pro-image.yml). Real Chromium loads
// local fixture pages (no network, no retailer), page.content() is fed to the
// shipped strict extractor, exactly as lookup.ts does. Exit 1 on any mismatch.
//   docker run --rm -v "$PWD/tests/ci-smoke.cjs:/tmp/smoke.cjs:ro" \
//     --entrypoint node streetmerchant:ci /tmp/smoke.cjs
const puppeteer = require('/app/node_modules/puppeteer');
const fixtures = require('/app/build/test/fixtures/ps5-pro-pages');
const {evaluateStrictPage} = require('/app/build/src/store/strict-page');
const {PlayStation} = require('/app/build/src/store/model/playstation');
const {Gamestop} = require('/app/build/src/store/model/gamestop');

const IN_STOCK = 'https://schema.org/InStock';
const linkOf = store => store.links.find(l => l.series === 'sonyps5pro');

const cases = [
  {name: 'sony out of stock', store: PlayStation, html: fixtures.sonyPage(), maxPrice: 899.99, ok: false},
  {name: 'sony in stock', store: PlayStation, html: fixtures.sonyPage({availability: IN_STOCK}), maxPrice: 899.99, ok: true},
  {name: 'sony in stock, configured ceiling above MSRP', store: PlayStation, html: fixtures.sonyPage({availability: IN_STOCK, price: '949.0'}), maxPrice: 1200, ok: false},
  {name: 'gamestop out of stock', store: Gamestop, html: fixtures.gamestopPage(), maxPrice: 899.99, ok: false},
  {name: 'gamestop in stock', store: Gamestop, html: fixtures.gamestopPage({offers: [fixtures.gamestopOffer({availability: IN_STOCK})]}), maxPrice: 899.99, ok: true},
  {name: 'gamestop wrong seller', store: Gamestop, html: fixtures.gamestopPage({offers: [fixtures.gamestopOffer({availability: IN_STOCK, seller: {name: 'Marketplace'}})]}), maxPrice: 899.99, ok: false},
  {name: 'challenge page', store: Gamestop, html: fixtures.CHALLENGE_PAGE, maxPrice: 899.99, ok: false, challenge: true},
];

(async () => {
  const browser = await puppeteer.launch({
    executablePath: process.env.PUPPETEER_EXECUTABLE_PATH,
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--disable-gpu'],
  });
  console.log(`chromium: ${await browser.version()}`);
  let failed = 0;
  try {
    for (const c of cases) {
      const page = await browser.newPage();
      await page.setContent(c.html);
      const link = linkOf(c.store);
      const result = evaluateStrictPage(
        {html: await page.content(), linkUrl: link.url, maxPrice: c.maxPrice, pageUrl: link.url},
        link.strictOffer
      );
      await page.close();
      const good = result.ok === c.ok && Boolean(result.challenge) === Boolean(c.challenge);
      if (!good) failed++;
      console.log(`${good ? 'ok  ' : 'FAIL'} ${c.name} -> ok=${result.ok} (${result.reason})`);
    }
  } finally {
    await browser.close();
  }
  process.exit(failed ? 1 : 0);
})().catch(error => {
  console.error(error);
  process.exit(1);
});
