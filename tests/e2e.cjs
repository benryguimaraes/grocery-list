// Browser test at iPhone size. Needs Playwright. Run: npm run e2e [folder for screenshots]
const { chromium, devices } = require('playwright');
const http = require('http');
const fs = require('fs');
const path = require('path');
const assert = require('assert/strict');

const root = path.join(__dirname, '..');
const shots = process.argv[2];
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png' };
// Served from a subfolder, like GitHub Pages.
const server = http.createServer((req, res) => {
  const p = new URL(req.url, 'http://x').pathname.replace(/^\/grocery-list\//, '');
  const file = path.join(root, p || 'index.html');
  if (!req.url.startsWith('/grocery-list/') || !fs.existsSync(file)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'text/plain' });
  res.end(fs.readFileSync(file));
});

(async () => {
  await new Promise((r) => server.listen(0, r));
  const url = `http://localhost:${server.address().port}/grocery-list/`;
  const browser = await chromium.launch();
  const { defaultBrowserType, ...phone } = devices['iPhone 13'];
  const ctx = await browser.newContext({ ...phone, permissions: ['clipboard-read', 'clipboard-write'] });
  const page = await ctx.newPage();
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  const step = async (name, fn) => { await fn(); console.log('ok -', name); };
  const shot = async (name) => { if (shots) await page.screenshot({ path: path.join(shots, name + '.png') }); };
  const btn = (name, exact = true) => page.getByRole('button', { name, exact });
  const tab = (name) => page.locator('#tabs').getByRole('button', { name }).click();
  const names = () => page.locator('.lines .text').evaluateAll((els) => els.map((e) => e.childNodes[0].textContent + '|' + (e.querySelector('small')?.textContent ?? '')));
  const add = async (name, qty = '', unit = '') => {
    await page.getByLabel('Item name').fill(name);
    await page.locator('.add').getByLabel('Quantity').fill(qty);
    await page.locator('.add').getByLabel('Unit').selectOption(unit);
    await btn('Add').click();
  };

  await page.goto(url);
  await step('tutorial shows first, practice leaves nothing behind', async () => {
    await page.getByText('Welcome').waitFor();
    assert.ok(!/false|undefined|null/.test(await page.locator('dialog').innerText()));
    await shot('1-tutorial');
    for (let i = 0; i < 3; i++) await btn('Next').click();
    await shot('2-tutorial-last');
    await btn('Practise with a sample').click();
    await btn('Copy request').click();
    await page.getByText(/^Copied/).waitFor();
    assert.match(await page.evaluate(() => navigator.clipboard.readText()), /Quick pickled vegetables/);
    await btn('Use a sample reply').click();
    await shot('3-import');
    await btn('Fill in the form').click();
    await page.getByText('Check the recipe').waitFor();
    await shot('4-form');
    await btn('Discard sample').click();
    await tab('Recipes');
    await page.getByText('No recipes yet').waitFor();
    await page.reload();
    await page.getByText('Your list is empty').waitFor();
    assert.equal(await page.locator('dialog').count(), 0);
  });

  await step('add, combine and group', async () => {
    await add('Carrots');
    await add('Rice', '200', 'g');
    await add('rice', '100', 'g');
    await add('Potatoes', '1.5', 'kg');
    await add('<b>Dog</b> thing', '2');
    await page.getByText('<b>Dog</b> thing is in Other.').waitFor();
    assert.deepEqual(await names(), ['Carrots|1', 'Potatoes|1.5 kg', 'Rice|300 g', '<b>Dog</b> thing|2']);
    assert.match(await page.locator('.total').innerText(), /Not included: <b>Dog<\/b> thing/);
  });

  await step('refuses blank names and bad quantities', async () => {
    await btn('Add').click();
    await page.getByText('Enter an item name.').waitFor();
    await add('Milk', 'lots');
    await page.getByText(/Enter the quantity/).waitFor();
    await page.getByLabel('Item name').fill('');
    assert.equal((await names()).length, 4);
  });

  await step('check off, edit, delete and undo', async () => {
    await page.getByRole('checkbox', { name: 'Carrots' }).check();
    assert.deepEqual((await names()).slice(0, 2), ['Potatoes|1.5 kg', 'Carrots|1']);
    await btn('Clear checked').click();
    assert.equal((await names()).length, 3);
    await btn('Undo').click();
    assert.equal((await names()).length, 4);
    await btn('Delete Rice').click();
    await btn('Undo').click();
    await page.locator('.lines .text', { hasText: 'Rice' }).click();
    await page.locator('dialog').getByLabel('Quantity').fill('1.2');
    await page.locator('dialog').getByLabel('Unit').selectOption('kg');
    await btn('Save').click();
    assert.ok((await names()).includes('Rice|1.2 kg'));
    await page.getByRole('checkbox', { name: 'Carrots' }).uncheck();
  });

  await step('suggests while typing', async () => {
    const box = page.getByLabel('Item name');
    await box.pressSequentially('chic');
    const options = page.locator('#suggestions').getByRole('option');
    await page.locator('#suggestions').getByRole('option', { name: /^Chicken breast/ }).waitFor();
    assert.ok(await options.count() <= 6);
    await shot('4b-suggest');
    await page.locator('#suggestions').getByRole('option', { name: /^Chicken breast/ }).tap();
    assert.equal(await box.inputValue(), 'Chicken breast');
    assert.equal(await options.count(), 0);
    await btn('Add').click();
    await page.getByText('Chicken breast is in Meat.').waitFor();
    await box.fill('scal');
    await page.locator('#suggestions').getByRole('option', { name: /Spring onion \(scallion\)/ }).waitFor();
    await box.press('ArrowDown');
    await box.press('Enter');
    assert.equal(await box.inputValue(), 'Spring onion');
    await box.fill('');
    await btn('Delete Chicken breast').click();
  });

  await step('a changed section is remembered', async () => {
    await add('Soy sauce');
    await btn('Change section').click();
    await page.locator('dialog').getByLabel('Section').selectOption('Pantry');
    await page.getByText('Always put Soy sauce in Pantry').waitFor();
    await shot('4c-section');
    await btn('Save').click();
    await btn('Delete Soy sauce').click();
    await page.reload();
    await add('soy sauce');
    await page.getByText('soy sauce is in Pantry.').waitFor();
    // Just this once: not remembered.
    await btn('Change section').click();
    await page.locator('dialog').getByLabel('Section').selectOption('Snacks');
    await page.getByLabel(/^Always put/).uncheck();
    await btn('Save').click();
    await btn('Delete soy sauce').click();
    await add('soy sauce');
    await page.getByText('soy sauce is in Pantry.').waitFor();
    await tab('Settings');
    await btn('Reset section for soy sauce').click();
    await tab('List');
    await btn('Delete soy sauce').click();
    await add('soy sauce');
    await page.getByText('soy sauce is in Asian.').waitFor();
    await btn('Delete soy sauce').click();
  });

  await step('own section: add, refuse duplicate', async () => {
    await add('Cat food', '3');
    await btn('Change section').click();
    await page.locator('dialog').getByLabel('Section').selectOption({ label: 'Add section…' });
    await page.getByLabel('Section name').fill('veg');
    await page.locator('dialog').last().getByRole('button', { name: 'Add section' }).click();
    await page.getByText('already exists').waitFor();
    await page.getByLabel('Section name').fill('Pets');
    await page.locator('dialog').last().getByRole('button', { name: 'Add section' }).click();
    await btn('Save').click();
    assert.ok((await page.locator('.group h2').allInnerTexts()).includes('Pets'));
  });

  await step('own price is used and remembered', async () => {
    await btn('Add price for Cat food').click();
    await page.getByLabel('Price ($)').fill('2.50');
    await btn('Save my price').click();
    await btn('Price of Cat food, $7.50').waitFor();
  });
  await page.waitForTimeout(100);
  await shot('5-list');

  const reply = JSON.stringify({ name: 'Bolognese', serves: 4, ingredients: [
    { name: 'Beef mince', quantity: 500, unit: 'g', section: 'Meat' }, { name: 'Eggs', quantity: 3, unit: '', section: 'Dairy' },
    { name: 'Rice', quantity: 400, unit: 'g', section: 'Pantry' }, { name: 'Water', quantity: 1, unit: 'cups', section: 'Other' },
    { name: 'Salt', quantity: null, unit: '', section: 'Pantry' }], ratio: '1 cup wine : 2 cups stock', steps: '1. <i>Fry</i>\n2. Simmer', link: 'https://example.com/r' });

  await step('import survives the app being closed midway', async () => {
    await tab('Recipes');
    await btn('Import with Claude').click();
    await page.getByLabel('Recipe text').fill('Bolognese for 4');
    await page.reload();
    assert.equal(await page.getByLabel('Recipe text').inputValue(), 'Bolognese for 4');
    await page.getByLabel("Claude's reply").fill(reply.slice(0, 90));
    await btn('Fill in the form').click();
    await page.getByText(/looks cut off/).waitFor();
    await page.getByLabel("Claude's reply").fill('```json\n' + reply + '\n```');
    await btn('Fill in the form').click();
    await page.locator('dialog input[type=file]').setInputFiles(path.join(root, 'icons/icon-512.png'));
    await page.locator('dialog .photo').waitFor();
    await btn('Save recipe').click();
    await page.getByText('Recipe saved').waitFor();
  });

  await step('recipe page shows everything as text', async () => {
    await page.locator('.card').click();
    await page.locator('dialog .photo').waitFor();
    await page.getByText('<i>Fry</i>').waitFor();
    assert.equal(await page.getByRole('link', { name: 'Open recipe web page' }).getAttribute('href'), 'https://example.com/r');
    await shot('6-recipe');
  });

  await step('4 serves to 1, combined into the list', async () => {
    await btn('Add to list').click();
    for (let i = 0; i < 3; i++) await btn('Fewer serves').click();
    const text = await page.locator('dialog').innerText();
    for (const s of ['125 g', '0.75', '100 g', '0.25 cup']) assert.ok(text.includes(s), s);
    assert.equal(await page.getByRole('checkbox', { name: /Water/ }).isChecked(), false);
    await shot('7-add-recipe');
    await btn('Add 4 items to list').click();
    const all = await names();
    for (const n of ['Beef mince|125 g', 'Eggs|0.75', 'Rice|1.3 kg', 'Salt|']) assert.ok(all.includes(n), n + ' in ' + all);
    assert.ok(!all.some((n) => n.startsWith('Water')));
  });
  await page.waitForTimeout(100);
  await shot('8-list-after');

  await step('edit and delete a recipe', async () => {
    await tab('Recipes');
    await page.locator('.card').click();
    await btn('Edit').click();
    await page.getByLabel('Name', { exact: true }).fill('Bolognese two');
    await btn('Add ingredient').click();
    await page.locator('.ing').last().getByLabel('Ingredient', { exact: true }).fill('Leek');
    await btn('Save recipe').click();
    await page.getByText('6 ingredients').waitFor();
    await page.locator('.card').click();
    await page.locator('dialog .photo').waitFor();
    await btn('Delete recipe').click();
    await btn('Undo').click();
    await page.locator('.card', { hasText: 'Bolognese two' }).waitFor();
    await btn('Type it in').click();
    await btn('Save recipe').click();
    await page.getByText('Enter a recipe name.').waitFor();
    await btn('Cancel').click();
  });

  await step('link a sauce to a recipe', async () => {
    const before = await page.evaluate(() => localStorage.getItem('grocery-list:data'));
    const ingredient = async (name, qty, unit) => {
      const row = page.locator('.ing:not(.linked)').last();
      await row.getByLabel('Ingredient', { exact: true }).fill(name);
      await row.getByLabel('Quantity').fill(qty);
      await row.getByLabel('Unit').selectOption(unit);
    };
    await btn('Type it in').click();
    await page.getByLabel('Name', { exact: true }).fill('White sauce');
    await page.getByLabel('Serves', { exact: true }).fill('4');
    await ingredient('Cream', '400', 'ml');
    await btn('Save recipe').click();

    await btn('Type it in').click();
    await page.getByLabel('Name', { exact: true }).fill('Creamy pasta');
    await ingredient('Pasta', '200', 'g');
    await btn('Add ingredient').click();
    await ingredient('White sauce', '1', 'cups');
    await page.getByLabel('Link a recipe').selectOption({ label: 'White sauce' });
    await page.getByLabel('Serves', { exact: true }).fill('2'); // the new link follows
    assert.equal(await page.getByLabel('Serves of White sauce used').inputValue(), '2');
    await page.getByLabel('Serves of White sauce used').scrollIntoViewIfNeeded();
    await shot('10-link-form');
    await page.getByLabel('Serves of White sauce used').fill('0');
    await btn('Save recipe').click();
    await page.getByText('Enter how many serves of White sauce this recipe uses.').waitFor();
    await page.getByLabel('Serves of White sauce used').fill('2');
    await btn('Save recipe').click();
    await page.getByText('2 ingredients · 1 linked').waitFor();
    await page.reload();

    // Open the sauce from the dish, then come back.
    await tab('Recipes');
    await page.locator('.card', { hasText: 'Creamy pasta' }).click();
    await shot('11-link-recipe');
    await page.locator('dialog .card', { hasText: 'White sauce' }).click();
    await page.getByText('400 ml').waitFor();
    await page.locator('dialog').last().getByRole('button', { name: 'Close' }).click();
    assert.equal(await page.locator('dialog[open]').count(), 1);

    await btn('Add to list').click();
    await btn('Fewer serves').click();
    const box = (name) => page.getByRole('checkbox', { name });
    await page.getByText('100 ml').waitFor(); // 1 serve of the dish needs 1 serve of the sauce
    assert.equal(await box(/^White sauce\s*0.5 cup/).isChecked(), false); // made, not bought
    await shot('12-link-add');
    await box(/^White sauce\s*1 serve/).uncheck();
    assert.equal(await box(/^Cream\s*100/).isChecked(), false);
    await btn('Add 1 item to list').waitFor();
    await box(/^White sauce\s*1 serve/).check();
    await btn('Add 2 items to list').click();
    const all = await names();
    for (const n of ['Pasta|100 g', 'Cream|100 ml']) assert.ok(all.includes(n), n + ' in ' + all);

    // The sauce can't link back to the dish. Deleting it unlinks it, and Undo restores both.
    await tab('Recipes');
    await page.locator('.card', { hasText: 'White sauce' }).click();
    await btn('Edit').click();
    assert.ok(!(await page.getByLabel('Link a recipe').locator('option').allTextContents()).includes('Creamy pasta'));
    await btn('Cancel').click();
    await page.locator('.card', { hasText: 'White sauce' }).click();
    await btn('Delete recipe').click();
    await page.getByText('White sauce deleted and unlinked from Creamy pasta').waitFor();
    assert.equal(await page.getByText('1 linked').count(), 0);
    await btn('Undo').click();
    await page.getByText('1 linked').waitFor();
    await page.evaluate((d) => localStorage.setItem('grocery-list:data', d), before);
    await page.reload();
  });

  await step('removing a section moves its items to Other', async () => {
    await tab('Settings');
    await shot('9-settings');
    await btn('Remove Pets').click();
    await tab('List');
    assert.match(await page.locator('.group').last().innerText(), /Other[\s\S]*Cat food/);
  });

  await step('works offline and keeps data', async () => {
    const before = await names();
    await page.evaluate(() => navigator.serviceWorker.ready);
    await ctx.setOffline(true);
    server.closeAllConnections(); await new Promise((r) => server.close(r));
    await page.reload();
    assert.deepEqual(await names(), before);
    await btn('Price of Cat food, $7.50').waitFor();
    await add('Offline apples', '1');
    await page.reload();
    assert.ok((await names()).includes('Offline apples|1'));
    await tab('Recipes');
    await page.locator('.card').click();
    await page.locator('dialog .photo').waitFor();
    await btn('Close').click();
  });

  await step('no sideways scrolling, even with long names or at 320px', async () => {
    await tab('List');
    await add('Supercalifragilistic'.repeat(5), '1');
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 660 });
      for (const t of ['List', 'Recipes', 'Settings']) {
        await tab(t);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${t} at ${width}`);
      }
    }
  });

  await step('guide replays from Settings; damaged data does not crash', async () => {
    await btn('Show the import guide').click();
    await btn('Skip').click();
    await page.evaluate(() => localStorage.setItem('grocery-list:data', '{oops'));
    await page.reload();
    await page.getByText(/could not be read/).waitFor();
    assert.equal(await page.evaluate(() => localStorage.getItem('grocery-list:data:damaged')), '{oops');
  });

  await step('a failed save is reported', async () => {
    await btn('Skip').click();
    await page.evaluate(() => { Storage.prototype.setItem = () => { throw new Error('full'); }; });
    await add('Milk');
    await page.getByText(/could not be saved/).waitFor();
  });

  const real = errors.filter((e) => !/ERR_INTERNET_DISCONNECTED|ERR_CONNECTION_REFUSED|Failed to load resource/.test(e));
  assert.deepEqual(real, []);
  await browser.close();
  console.log('All browser checks passed');
})().catch((e) => { console.error(e); process.exit(1); });
