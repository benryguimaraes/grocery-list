import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as L from '../js/logic.js';
import { tidy } from '../js/store.js';

const item = (name, qty, unit = '', extra = {}) => ({ id: name, name, qty, unit, section: 'Other', checked: false, ...extra });
const data = JSON.parse(readFileSync(new URL('../prices.json', import.meta.url)));
const index = L.indexPrices(data);
const cost = (name, qty, unit = '', mine = {}) => L.estimateCost(item(name, qty, unit), L.findPrice(name, index, mine));
const price = (name) => data.items.find((p) => p.name === name).price;

test('scales a recipe down and up', () => {
  const r = { serves: 4, ingredients: [item('Mince', 500, 'g'), item('Eggs', 3), item('Salt', null)] };
  assert.deepEqual(L.scaleRecipe(r, 1).map((i) => i.qty), [125, 0.75, null]);
  assert.deepEqual(L.scaleRecipe(r, 10).map((i) => i.qty), [1250, 7.5, null]);
});

test('shows at most two decimals but keeps precision', () => {
  assert.equal(L.formatQty(0.75, ''), '0.75');
  assert.equal(L.formatQty(1 / 3, 'cups'), '0.33 cup');
  assert.equal(L.formatQty(2, 'cups'), '2 cups');
  assert.equal(L.formatNumber(0.001), '<0.01');
  assert.equal(L.scaleQty(L.scaleQty(1, 3, 1), 1, 3), 1);
});

test('reads quantities', () => {
  for (const [s, n] of [['2', 2], ['0,5', 0.5], ['.5', 0.5], ['1/2', 0.5], ['1 1/2', 1.5], ['1½', 1.5], ['', null]]) assert.equal(L.parseQty(s), n, s);
  for (const s of ['0', '-1', 'abc', '1/0', '1.2.3', 0, Infinity]) assert.ok(Number.isNaN(L.parseQty(s)), String(s));
});

test('combines matching items', () => {
  let l = L.addToList([], item('Rice', 200, 'g'));
  l = L.addToList(l, item('rice ', 100, 'g'));
  assert.deepEqual([l.length, l[0].qty, l[0].unit], [1, 300, 'g']);
  assert.deepEqual(L.addAmounts({ qty: 900, unit: 'g' }, { qty: 0.2, unit: 'kg' }), { qty: 1.1, unit: 'kg' });
  assert.deepEqual(L.addAmounts({ qty: 0.2, unit: 'L' }, { qty: 100, unit: 'ml' }), { qty: 300, unit: 'ml' });
  assert.equal(L.addToList([item('Tomatoes', 2)], item('tomato', 1))[0].qty, 3);
  assert.equal(L.addToList([item('Salt', null)], item('salt', 1, 'tsp'))[0].unit, 'tsp');
});

test('keeps apart what cannot be combined', () => {
  assert.equal(L.addToList([item('Rice', 200, 'g')], item('Rice', 1, 'cups')).length, 2);
  assert.equal(L.addAmounts({ qty: 1, unit: 'g' }, { qty: 1, unit: 'ml' }), null);
  const l = L.addToList([item('Rice', 200, 'g', { checked: true })], item('Rice', 100, 'g'));
  assert.deepEqual(l.map((i) => i.qty), [200, 100]);
});

test('groups in shop order with checked items last', () => {
  const g = L.groupItems([
    item('Soap', 1, '', { section: 'Household' }), item('A', 1, '', { section: 'Veg', checked: true }),
    item('B', 1, '', { section: 'Veg' }), item('Dog food', 1, '', { section: 'Pets' }), item('Lost', 1, '', { section: 'Gone' }),
  ], ['Pets']);
  assert.deepEqual(g.map((x) => [x.section, x.items.map((i) => i.name).join()]),
    [['Veg', 'B,A'], ['Household', 'Soap'], ['Pets', 'Dog food'], ['Other', 'Lost']]);
});

test('estimates whole packs and loose weight', () => {
  assert.equal(cost('Eggs', 0.75), price('Eggs'));
  assert.equal(cost('Eggs', 13), 2 * price('Eggs'));
  assert.equal(cost('Beef mince', 125, 'g'), price('Beef mince') / 8);
  assert.equal(cost('Rice', 1000, 'g'), price('White rice'));
  assert.equal(cost('Rice', 1100, 'g'), 2 * price('White rice'));
  assert.equal(cost('Milk', 2), 2 * price('Milk'));
  assert.equal(cost('Soy sauce', 2, 'tbs'), price('Soy sauce'));
  assert.equal(cost('Salt', null), price('Salt'));
  assert.equal(cost('Tinned tomatoes (400 g tin)', 2), 2 * price('Tinned tomatoes'));
  assert.equal(cost('Fresh basil', 1), price('Basil'));
});

test('does not guess a price', () => {
  assert.equal(cost('Unicorn steak', 1), null);
  assert.equal(cost('Coconut water', 1), null);
  assert.equal(cost('constructor', 1), null);
  assert.equal(cost('Beef mince', 1), null); // no weight for "one mince"
  const t = L.estimateTotal([item('Eggs', 1), item('Unicorn steak', 1)], index, {});
  assert.deepEqual([t.total, t.missing], [price('Eggs'), ['Unicorn steak']]);
});

test("the user's price wins and survives a price update", () => {
  const mine = { [L.nameKey('Eggs')]: { price: 9, sold: 'pack', packQty: 6, packUnit: '' } };
  assert.equal(cost('eggs', 7, '', mine), 18);
  const updated = structuredClone(data);
  updated.items.find((p) => p.name === 'Eggs').price = 99;
  assert.equal(L.estimateCost(item('Eggs', 1), L.findPrice('Eggs', L.indexPrices(updated), mine)), 9);
});

test('every built-in price gives an estimate for a typical line', () => {
  for (const p of data.items) {
    const unit = p.sold === 'kg' ? 'kg' : p.packUnit;
    assert.ok(L.estimateCost(item(p.name, p.packQty || 1, unit), L.findPrice(p.name, index)) > 0, p.name);
  }
});

test('accepts the price file and rejects bad ones', () => {
  assert.deepEqual(L.priceFileProblems(data), []);
  const bad = (change) => { const d = structuredClone(data); change(d); return L.priceFileProblems(d).length; };
  assert.ok(bad((d) => { d.items[0].price = '4'; }));
  assert.ok(bad((d) => { d.items[0].price = -1; }));
  assert.ok(bad((d) => { d.items[0].sold = 'box'; }));
  assert.ok(bad((d) => { d.items[1].name = d.items[0].name; }));
  assert.ok(bad((d) => { d.updated = 'soon'; }));
  assert.ok(bad((d) => { d.items = []; }));
  assert.ok(L.priceFileProblems(null).length);
});

test('price updates must move more than 5% and at most 50%, with a source', () => {
  const base = { updated: '2027-01-01', items: [{ name: 'Oats', price: 2.5, sold: 'pack', packQty: 500, packUnit: 'g', source: 'estimate', checked: '2027-01-01' }] };
  const update = (price, more = {}) => {
    const d = structuredClone(base);
    d.updated = '2027-01-15';
    Object.assign(d.items[0], { price, source: 'https://example.com', checked: '2027-01-15', ...more });
    return L.priceUpdateProblems(base, d);
  };
  assert.deepEqual(update(2.7), []);
  assert.deepEqual(update(3.75), []);
  assert.match(update(2.6)[0], /not more than 5%/);
  assert.match(update(4)[0], /over 50%/);
  assert.match(update(2.8, { source: 'estimate' })[0], /web source/);
  assert.match(update(2.8, { packQty: 1 })[0], /only price/);
  const fewer = structuredClone(data);
  fewer.items.pop();
  assert.ok(L.priceUpdateProblems(data, fewer).length);
});

test('keeps what is usable from damaged saved data', () => {
  const s = tidy({ items: [null, { name: 'Milk', qty: 'x', unit: 'zz' }, { name: 5 }], recipes: 'no', customSections: [1, 'Pets'], myPrices: { egg: { price: -1 } } });
  assert.deepEqual([s.items.length, s.items[0].qty, s.items[0].unit, s.recipes, s.customSections, s.myPrices], [1, null, '', [], ['Pets'], {}]);
  assert.equal(tidy([]).items.length, 0);
});

const section = (name, mine) => L.sectionFor(name, index, mine);

test('puts items in a section', () => {
  for (const [name, want] of Object.entries({
    Carrots: 'Veg', bananas: 'Fruit', 'Fresh basil': 'Veg', 'Scotch fillet': 'Meat', prawns: 'Fish', 'Soy sauce': 'Asian', 'Taco shells': 'Mexican',
    'Smoked cheddar cheese': 'Dairy', 'Frozen spinach': 'Frozen', 'Tinned peaches': 'Tinned', 'Chicken kiev': 'Meat', 'Dog food': 'Household',
    'Peanut butter': 'Pantry', 'Tinned tomatoes (400 g tin)': 'Tinned', Shampoo: 'Personal Care', Xyzzy: 'Other', '(big)': 'Other', constructor: 'Other',
  })) assert.equal(section(name), want, name);
});

test('a saved section wins', () => {
  assert.equal(section('soy sauces', { 'soy sauce': 'Pantry' }), 'Pantry');
  assert.equal(section('Fresh basil', { basil: 'Fruit' }), 'Fruit');
});

test('suggests by start of name, then start of a word, then other names', () => {
  const s = (q, history) => L.suggest(q, index, history).map((x) => x.name);
  assert.ok(s('car').includes('Carrots'));
  assert.ok(s('sauce').includes('Soy sauce') || s('sauce').length === 6);
  assert.deepEqual(L.suggest('courg', index).map((x) => [x.name, x.alias]), [['Zucchini', 'courgette']]);
  assert.equal(s('ca', ['Cat food', 'cat food'])[0], 'Cat food');
  assert.equal(new Set(s('chicken').map(L.nameKey)).size, 6);
  assert.deepEqual([s(''), s('  '), s('zzz'), s('(')], [[], [], [], []]);
  assert.deepEqual(s('weet-bix'), []); // nothing more to offer
});

test('history keeps recent names first without repeats', () => {
  assert.deepEqual(L.remember(['Milk', 'Eggs'], ['egg', 'Rice']), ['egg', 'Rice', 'Milk']);
  assert.equal(L.remember(Array.from({ length: 400 }, (_, i) => 'item' + i), []).length, 300);
});

test('older saved data gains a history and keeps its items', () => {
  const s = tidy({ items: [{ name: 'Milk', qty: 1, unit: '', section: 'Dairy' }], recipes: [], lastSection: 'Fruit' });
  assert.deepEqual([s.items[0].section, s.history, s.mySections], ['Dairy', ['Milk'], {}]);
});

test('knows brand names and other listed products', () => {
  for (const [name, want] of Object.entries({
    'Tim Tams': 'Snacks', coke: 'Snacks', Nutella: 'Pantry', camembert: 'Dairy', 'Chicken nuggets': 'Frozen', 'Coffee pods': 'Pantry',
    'Huggies nappies size 4': 'Personal Care', 'OMO laundry liquid': 'Household', 'Sirena tuna': 'Tinned', 'Lamb bones': 'Meat',
  })) {
    assert.equal(section(name), want, name);
    assert.ok(L.estimateCost({ qty: null, unit: '' }, L.findPrice(name, index)) > 0, name);
  }
  // Two packets, not two biscuits or two nappies.
  for (const name of ['Tim Tams', 'Nappies', 'Coffee capsules']) {
    const p = L.findPrice(name, index);
    assert.equal(L.estimateCost({ qty: 2, unit: '' }, p), 2 * p.price, name);
  }
  assert.equal(L.suggest('milk', index)[0].name, 'Milk'); // plain items before brands
});

const sauce = { id: 's', name: 'Sauce', serves: 4, ingredients: [{ name: 'Milk', qty: 400, unit: 'ml', section: 'Dairy' }], uses: [{ id: 'k', serves: 2 }] };
const stock = { id: 'k', name: 'Stock', serves: 8, ingredients: [{ name: 'Celery', qty: 4, unit: '', section: 'Veg' }] };
const dish = { id: 'd', name: 'Lasagne', serves: 4, ingredients: [{ name: 'Beef mince', qty: 500, unit: 'g', section: 'Meat' }], uses: [{ id: 's', serves: 2 }] };

test('scales linked recipes, including links inside them', () => {
  const parts = L.recipeParts(dish, 2, [sauce, stock, dish]);
  assert.deepEqual(parts.map((p) => [p.recipe.name, p.serves, p.ingredients[0].qty]), [['Lasagne', 2, 250], ['Sauce', 1, 100], ['Stock', 0.5, 0.25]]);
  assert.deepEqual(parts[2].path, ['d', 's', 'k']);
});

test('links cannot go in a circle', () => {
  const all = [sauce, stock, dish];
  const ids = (id) => L.linkableRecipes(id, all).map((r) => r.id);
  assert.deepEqual([ids('k'), ids('s'), ids('d'), ids(undefined)], [[], ['k'], ['s', 'k'], ['s', 'k', 'd']]);
  const loop = [{ ...stock, uses: [{ id: 's', serves: 1 }] }, sauce];
  assert.equal(L.recipeParts(sauce, 4, loop).length, 2); // damaged data still ends
});

test('deleting a recipe removes links to it, and saved links are checked', () => {
  assert.deepEqual(L.removeRecipe('s', [sauce, stock, dish]).map((r) => [r.id, r.uses || []]), [['k', []], ['d', []]]);
  const s = tidy({ recipes: [{ ...dish, uses: [{ id: 's', serves: 2 }, { id: 's', serves: 3 }, { id: 'gone', serves: 1 }, { id: 's', serves: 'x' }, null] }, sauce] });
  assert.deepEqual(s.recipes.map((r) => r.uses), [[{ id: 's', serves: 2 }], []]);
  assert.deepEqual(tidy({ recipes: [{ name: 'Old', serves: 2, ingredients: [] }] }).recipes[0].uses, []);
});
