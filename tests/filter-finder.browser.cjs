const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const { chromium } = require('playwright-core');

const origin = process.env.HTFO_PREVIEW || 'http://127.0.0.1:8765';
const catalog = require('../filter-compatibility.json');
const retail = require('../retail-catalog.json');
const browserErrors = [];
after(() => assert.deepEqual(browserErrors, []));

async function pageFor(t, options = {}) {
  const args = process.env.HTFO_CHROME_SINGLE_PROCESS ? ['--single-process', '--no-zygote', '--disable-gpu'] : [];
  const browser = await chromium.launch({ executablePath: process.env.HTFO_CHROME, args });
  t.after(() => browser.close());
  const page = await browser.newPage(options);
  // Keep every test offline with respect to payment, CRM, manufacturer sites and analytics.
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    return url.origin === origin ? route.continue() : route.abort();
  });
  page.on('pageerror', error => browserErrors.push(error.message));
  return page;
}

function finder(brand, model, year) {
  return origin + '/filter-finder.html?' + new URLSearchParams({ brand, model, year: year || '' });
}
const status = page => page.locator('#status').textContent();
const cards = page => page.locator('.finder-product');

test('every listed site model has a finder record and fails closed without a model year', async t => {
  const page = await pageFor(t);
  await page.goto(origin + '/hot-tubs.html');
  const urls = await page.locator('.model-actions a[href^="filter-finder"]').evaluateAll(links => links.map(link => link.href));
  const models = Object.values(catalog.brands).reduce((n, brand) => n + Object.keys(brand.models).length, 0);
  assert.equal(new Set(urls).size, models);
  assert.ok(models > 90);
  for (const url of urls) {
    await page.goto(url);
    await page.waitForFunction(() => !document.querySelector('#model').disabled);
    const expected = new URL(url).searchParams.get('model');
    assert.equal(await page.locator('#model').inputValue(), expected);
    assert.doesNotMatch(await status(page), /Verified replacement/);
    assert.equal(await page.getByRole('button', { name: 'Add to cart' }).count(), 0);
  }
});

test('both Cal configurations, unknown model, missing photo and documented Stream quantity', async t => {
  const page = await pageFor(t);
  await page.goto(finder('Cal Spas', 'Aloha'));
  await cards(page).last().waitFor();
  assert.equal(await cards(page).count(), 2);
  assert.match(await cards(page).first().innerText(), /female coarse SAE thread/);
  assert.match(await cards(page).last().innerText(), /2 in opening/);
  assert.match(await cards(page).last().innerText(), /Product photo unavailable/);
  await page.locator('#model').selectOption('other');
  assert.match(await status(page), /don’t have this model/);
  assert.equal(await cards(page).count(), 0);
  await page.goto(finder('Innova Spas', 'Stream 220V'));
  await cards(page).first().waitFor();
  assert.match(await cards(page).first().innerText(), /Cartridges per spa\s+2/);
  assert.doesNotMatch(await status(page), /Verified replacement/);
  await page.goto(finder('American Whirlpool', '982'));
  await page.waitForFunction(() => document.querySelector('#status').textContent.includes('No cartridge match'));
});

test('documented shared cartridge, year guard, absent price and missing retail or finder catalog', async t => {
  const page = await pageFor(t);
  for (const [brand, model, year, exact] of [
    ['AquaSolus', 'Cove', '2025', true],
    ['AquaSolus', 'Cove', '2024', false],
    ['Eco Spas', 'E2', '', false],
  ]) {
    await page.goto(finder(brand, model, year));
    await cards(page).first().waitFor();
    assert.match(await cards(page).first().innerText(), /FC-0359/);
    assert.equal((await status(page)).startsWith('Verified'), exact);
    assert.equal(await page.getByRole('button', { name: 'Add to cart' }).count(), 0);
  }
  await page.route('**/retail-catalog.json', route => route.fulfill({ status: 503 }));
  await page.goto(finder('AquaSolus', 'Cove', '2025'));
  await page.getByText('Preview price $36.35 per cartridge').waitFor();
  await page.route('**/filter-compatibility.json', route => route.fulfill({ status: 503 }));
  await page.reload();
  await page.getByText(/Filter information could not be loaded/).waitFor();
  assert.equal(await page.locator('#brand').isDisabled(), true);
});

test('sourced U.S. price matches display per cartridge while ordering remains unavailable', async t => {
  const page = await pageFor(t);
  await page.goto(finder('Cal Spas', 'Aloha'));
  await page.getByText('Preview price $79.77 per cartridge').waitFor();
  await page.getByText('Preview price $54.47 per cartridge').waitFor();
  assert.equal(await page.getByRole('link', { name: 'View price source' }).count(), 2);
  assert.equal(await page.getByRole('button', { name: 'Add to cart' }).count(), 0);
  await page.goto(finder('American Whirlpool', '101'));
  await page.getByText('Contact HTFO to confirm ordering and price.').waitFor();
  assert.equal(await page.getByRole('link', { name: 'View price source' }).count(), 0);
});

test('missing cartridge data and failed approved photo load fall back safely', async t => {
  const page = await pageFor(t);
  const data = structuredClone(catalog);
  const product = data.products.find(entry => entry.id === 'fc-0359');
  delete product.bottom;
  product.photo = { approved: true, src: 'missing-test-photo.png' };
  await page.route('**/filter-compatibility.json', route => route.fulfill({ json: data }));
  await page.route('**/missing-test-photo.png', route => route.fulfill({ status: 404 }));
  await page.goto(finder('AquaSolus', 'Cove', '2025'));
  await page.getByText('Product photo unavailable.').waitFor();
  assert.doesNotMatch(await status(page), /Verified replacement/);
  assert.equal(await page.getByRole('button', { name: 'Add to cart' }).count(), 0);
});

test('approved fixture SKU merges quantities across models and uses the existing annual AutoShip cart', async t => {
  const page = await pageFor(t);
  const fixture = { sku: 'TEST-FILTER', name: 'Test filter', type: 'spa-filter', approved: true,
    availability: 'available-to-order', price_cents: 2399 };
  const data = structuredClone(catalog);
  data.products.find(product => product.id === 'fc-0359').sku = fixture.sku;
  await page.route('**/filter-compatibility.json', route => route.fulfill({ json: data }));
  let product = fixture;
  let duplicates = [];
  await page.route('**/retail-catalog.json', route => route.fulfill({ json: {
    ...retail, products: [...retail.products, product, ...duplicates],
  } }));
  for (const model of ['Cove', 'Brook']) {
    await page.goto(finder('AquaSolus', model, '2025'));
    const qty = page.getByRole('spinbutton', { name: 'Quantity' });
    await qty.waitFor();
    assert.equal(await qty.inputValue(), '2');
    await page.getByLabel('Purchase option').selectOption('annual');
    await page.getByRole('button', { name: 'Add to cart', exact: true }).click();
  }
  await page.getByLabel('Purchase option').selectOption('once');
  await page.getByRole('spinbutton', { name: 'Quantity' }).fill('1');
  await page.getByRole('button', { name: 'Add to cart', exact: true }).click();
  await page.locator('.cart-fab').click();
  await page.waitForURL('**/cart.html');
  const cart = await page.evaluate(() => HTFOCart.get());
  assert.deepEqual(cart.map(({ sku, qty, autoship, frequencyMonths, price }) => ({ sku, qty, autoship, frequencyMonths, price })), [
    { sku: fixture.sku, qty: 4, autoship: true, frequencyMonths: 12, price: 23.99 },
    { sku: fixture.sku, qty: 1, autoship: false, frequencyMonths: 12, price: 23.99 },
  ]);
  for (const variant of [{ price_cents: null }, { approved: false }, { availability: 'pending' }]) {
    product = { ...fixture, ...variant };
    await page.goto(finder('AquaSolus', 'Cove', '2025'));
    await page.evaluate(() => fetch('retail-catalog.json'));
    assert.equal(await page.evaluate(() => HTFOCart.publishedFilter('TEST-FILTER')), undefined);
    assert.equal(await page.getByRole('button', { name: 'Add to cart', exact: true }).count(), 0);
  }
  product = fixture;
  duplicates = [{ ...fixture, sku: 'test-filter' }];
  await page.goto(finder('AquaSolus', 'Cove', '2025'));
  await page.getByText('Preview price $36.35 per cartridge').waitFor();
  assert.equal(await page.evaluate(() => HTFOCart.publishedFilter('TEST-FILTER')), undefined);
});

test('homepage, accessory, brand, and model overlay links open the finder', async t => {
  const page = await pageFor(t);
  for (const file of ['index.html', 'accessories.html']) {
    await page.goto(origin + '/' + file);
    assert.ok(await page.locator('a[href="filter-finder.html"]').count());
  }
  for (const slug of ['american-whirlpool', 'vita-spas', 'cal-spas', 'aquasolus', 'eco-spas', 'innova-spas']) {
    await page.goto(origin + '/brand.html?brand=' + slug);
    await page.locator('#app a[href^="filter-finder.html?brand="]').first().click();
    await page.waitForURL('**/filter-finder.html?brand=*');
    await page.waitForFunction(() => !!document.querySelector('#brand').value);
  }
  await page.goto(origin + '/hot-tubs.html');
  await page.evaluate(() => SpaExplorer.open('American Whirlpool', '101'));
  await page.locator('[data-filter]').click();
  await page.waitForURL('**/filter-finder.html?*');
  await page.waitForFunction(() => document.querySelector('#model').value === '101');
});

test('desktop, tablet and mobile fit the viewport and load the approved logo', async t => {
  for (const [name, width, height] of [['desktop', 1440, 1080], ['tablet', 768, 1024], ['mobile', 390, 844]]) {
    const page = await pageFor(t, { viewport: { width, height } });
    await page.goto(finder('Cal Spas', 'Aloha'));
    await cards(page).last().waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert.ok(await page.locator('.logo img').evaluate(img => img.complete && img.naturalWidth > 0));
    if (process.env.HTFO_SCREENSHOTS && name !== 'tablet') {
      await page.screenshot({ path: path.join(process.env.HTFO_SCREENSHOTS, 'filter-finder-' + name + '.png'), fullPage: true });
    }
  }
});

test('server rejects unapproved filter SKUs even when sent directly or as an alias', async () => {
  const server = fs.readFileSync(path.join(__dirname, '../backend/server.js'), 'utf8');
  const fn = server.match(/async function verifiedStoreItems[\s\S]*?\n}/)[0];
  const product = { sku: 'TEST-FILTER', name: 'Test filter', price_cents: 2399, type: 'spa-filter',
    availability: 'available-to-order', approved: false };
  const excludedRetailSkus = new Set();
  const run = vm.runInNewContext(fn + '\nverifiedStoreItems', {
    cleanItems: items => items, retailCatalog: new Map([['test-filter', product], ['alias', product]]), excludedRetailSkus,
  });
  for (const id of ['TEST-FILTER', 'ALIAS', 'UNKNOWN']) await assert.rejects(run([{ id }]), /unavailable/);
  product.approved = true;
  assert.equal((await run([{ id: 'ALIAS' }]))[0].original_price, 23.99);
  excludedRetailSkus.add('test-filter');
  await assert.rejects(run([{ id: 'ALIAS' }]), /unavailable/);
});
