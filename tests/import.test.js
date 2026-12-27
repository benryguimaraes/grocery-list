import test from 'node:test';
import assert from 'node:assert/strict';
import { buildRequest, readReply, safeLink, SAMPLE_REPLY } from '../js/import.js';
import { SECTIONS } from '../js/logic.js';

const read = (r) => readReply(typeof r === 'string' ? r : JSON.stringify(r), SECTIONS);
const one = (i) => read({ name: 'X', serves: 2, ingredients: [i] });

test('reads the sample, alone or with text around it', () => {
  for (const r of [SAMPLE_REPLY, 'Here you go:\n```json\n' + SAMPLE_REPLY + '\n```\nEnjoy!']) {
    const { recipe, notes } = read(r);
    assert.deepEqual([recipe.serves, recipe.ingredients.length, notes], [4, 6, []]);
    assert.deepEqual(recipe.ingredients[2], { name: 'Sugar', qty: 1, unit: 'tbs', section: 'Pantry' });
  }
});

test('copes with curly quotes', () => {
  assert.equal(read('{“name”: “Soup”, “serves”: 2, “ingredients”: [{“name”: “Leek”, “quantity”: 1, “unit”: “”, “section”: “Veg”}]}').recipe.name, 'Soup');
});

test('explains replies it cannot use', () => {
  assert.match(read('').error, /Paste/);
  assert.match(read('Sorry, no.').error, /recipe data/);
  assert.match(read(SAMPLE_REPLY.slice(0, 200)).error, /cut off/);
  assert.match(read({ error: 'not a recipe' }).error, /not a recipe/);
  assert.match(read({ name: 'X' }).error, /ingredient/);
  assert.match(read({ ingredients: [] }).error, /ingredient/);
});

test('normalises or flags units', () => {
  assert.equal(one({ name: 'Oil', quantity: 2, unit: 'tablespoons' }).recipe.ingredients[0].unit, 'tbs');
  assert.deepEqual(one({ name: 'Beef', quantity: 1, unit: 'lb' }).recipe.ingredients[0], { name: 'Beef', qty: 454, unit: 'g', section: 'Other' });
  const odd = one({ name: 'Parsley', quantity: 1, unit: 'bunch' });
  assert.equal(odd.recipe.ingredients[0].name, 'Parsley (bunch)');
  assert.equal(odd.notes.length, 1);
});

test('leaves unknown amounts and serves blank', () => {
  const { recipe, notes } = read({ name: 'X', serves: null, ingredients: [{ name: 'Salt', quantity: null, unit: '' }, { name: 'Rice', quantity: 'some', unit: 'g' }] });
  assert.deepEqual([recipe.serves, recipe.ingredients.map((i) => i.qty), notes.length], [null, [null, null], 2]);
});

test('accepts only web links', () => {
  assert.equal(safeLink('javascript:alert(1)'), '');
  assert.equal(safeLink('example.com'), '');
  assert.equal(safeLink(' https://example.com/a '), 'https://example.com/a');
});

test('the request includes sections, step choice and recipe text', () => {
  const r = buildRequest({ text: 'Soup', steps: false, sections: ['Veg', 'Pets'] });
  assert.match(r, /Veg, Pets/);
  assert.match(r, /"steps": use ""/);
  assert.match(r, /"""\nSoup\n"""/);
  assert.match(buildRequest({ text: '', steps: true, sections: [] }), /photo, link or text I add/);
});
