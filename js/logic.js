// Pure list, recipe and price logic. No page code, so it can be tested in Node.

export const UNITS = ['', 'g', 'kg', 'ml', 'L', 'cups', 'tsp', 'tbs'];
export const OTHER = 'Other';
export const SECTIONS = ['Fruit', 'Veg', 'Meat', 'Fish', 'Dairy', 'Bakery', 'Frozen', 'Pantry',
  'Tinned', 'Asian', 'Mexican', 'Snacks', 'Household', 'Personal Care', OTHER];

export const allSections = (custom = []) => [...SECTIONS.slice(0, -1), ...custom, OTHER];

export const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 9);

const clean = (n) => Number(n.toPrecision(12)); // hides 0.1 + 0.2 noise without losing real precision

// ---------- Names ----------

function singular(word) {
  if (word.length < 3) return word;
  if (/ies$/.test(word)) return word.slice(0, -3) + 'y';
  if (/ie$/.test(word)) return word.slice(0, -2) + 'y';
  if (/(oes|ches|shes|xes|sses)$/.test(word)) return word.slice(0, -2);
  if (/(ss|us|is)$/.test(word)) return word;
  return word.replace(/s$/, '');
}

export const nameKey = (name) =>
  String(name).toLowerCase().trim().split(/\s+/).map(singular).join(' ');

// ---------- Quantities ----------

const FRACTIONS = { '¼': 1 / 4, '½': 1 / 2, '¾': 3 / 4, '⅓': 1 / 3, '⅔': 2 / 3, '⅛': 1 / 8 };

/** "2", "0,5", "1/2", "1 1/2", "1½" -> number. Blank -> null. Anything else, or not above 0 -> NaN. */
export function parseQty(input) {
  if (typeof input === 'number') return input > 0 && Number.isFinite(input) ? input : NaN;
  const s = String(input ?? '').trim();
  if (!s) return null;
  let m;
  let n = NaN;
  if (/^(\d+([.,]\d*)?|[.,]\d+)$/.test(s)) n = Number(s.replace(',', '.'));
  else if ((m = s.match(/^(?:(\d+)\s+)?(\d+)\s*\/\s*(\d+)$/))) n = Number(m[1] || 0) + m[2] / m[3];
  else if ((m = s.match(/^(\d*)\s*([¼½¾⅓⅔⅛])$/))) n = Number(m[1] || 0) + FRACTIONS[m[2]];
  return n > 0 && Number.isFinite(n) ? n : NaN;
}

export function formatNumber(n) {
  const r = Math.round(n * 100) / 100;
  return r === 0 && n > 0 ? '<0.01' : String(r);
}

export function formatQty(qty, unit) {
  if (qty == null) return '';
  const u = unit === 'cups' && qty <= 1 ? 'cup' : unit;
  return u ? `${formatNumber(qty)} ${u}` : formatNumber(qty);
}

export const formatMoney = (n) => '$' + n.toFixed(2);

export const scaleQty = (qty, from, to) => (qty == null ? null : (qty * to) / from);

const PAIRS = [['g', 'kg'], ['ml', 'L']];

/** Adds two amounts, or returns null when their units can't be added. */
export function addAmounts(a, b) {
  if (a.qty == null) return { qty: b.qty, unit: b.unit };
  if (b.qty == null) return { qty: a.qty, unit: a.unit };
  if (a.unit === b.unit) return { qty: clean(a.qty + b.qty), unit: a.unit };
  const pair = PAIRS.find((p) => p.includes(a.unit) && p.includes(b.unit));
  if (!pair) return null;
  const [small, big] = pair;
  const total = a.qty * (a.unit === big ? 1000 : 1) + b.qty * (b.unit === big ? 1000 : 1);
  return total >= 1000 ? { qty: clean(total / 1000), unit: big } : { qty: clean(total), unit: small };
}

// ---------- List ----------

/** Returns a new list with `entry` combined into a matching unchecked item, or added as a new line. */
export function addToList(items, entry) {
  const key = nameKey(entry.name);
  const same = items.filter((i) => !i.checked && nameKey(i.name) === key);
  // Prefer a line with a real quantity over one without.
  const target = same.find((i) => i.qty != null && addAmounts(i, entry)) || same.find((i) => addAmounts(i, entry));
  if (target) {
    const sum = addAmounts(target, entry);
    return items.map((i) => (i === target ? { ...i, ...sum } : i));
  }
  const { name, qty, unit, section } = entry;
  return [...items, { id: newId(), name: name.trim(), qty, unit, section, checked: false }];
}

/** Sections in shop order, each with unchecked items first. Empty sections are left out. */
export function groupItems(items, custom = []) {
  const names = allSections(custom);
  return names
    .map((section) => {
      const mine = items.filter((i) => (names.includes(i.section) ? i.section : OTHER) === section);
      return { section, items: [...mine.filter((i) => !i.checked), ...mine.filter((i) => i.checked)] };
    })
    .filter((g) => g.items.length);
}

export const scaleRecipe = (recipe, serves) =>
  recipe.ingredients.map((i) => ({ ...i, qty: scaleQty(i.qty, recipe.serves, serves) }));

/**
 * A recipe and the recipes linked to it, scaled. The first part is the recipe itself.
 * `path` holds the ids leading to a part. A recipe is never followed into itself.
 */
export function recipeParts(recipe, serves, recipes, path = []) {
  const here = [...path, recipe.id];
  const linked = (recipe.uses || []).flatMap((u) => {
    const r = recipes.find((x) => x.id === u.id);
    return r && !here.includes(r.id) ? recipeParts(r, scaleQty(u.serves, recipe.serves, serves), recipes, here) : [];
  });
  return [{ recipe, serves, path: here, ingredients: scaleRecipe(recipe, serves) }, ...linked];
}

/** Recipes that can be linked to recipe `id` without going round in a circle. */
export const linkableRecipes = (id, recipes) =>
  recipes.filter((r) => !id || !recipeParts(r, 1, recipes).some((p) => p.recipe.id === id));

/** Removes a recipe and every link to it. */
export const removeRecipe = (id, recipes) => recipes.filter((r) => r.id !== id)
  .map((r) => (r.uses?.some((u) => u.id === id) ? { ...r, uses: r.uses.filter((u) => u.id !== id) } : r));

// ---------- Prices ----------

const ML = { ml: 1, L: 1000, cups: 250, tsp: 5, tbs: 20 }; // Australian measures
const DESCRIPTORS = new Set(('fresh large small medium ripe chopped diced sliced grated crushed peeled finely roughly ' +
  'thinly organic lean boneless skinless raw free range free-range unsalted salted whole baby').split(' ').map(singular));

/** Name without brackets, anything after a comma, and words such as "fresh" or "chopped". */
export function plainKey(name) {
  const words = nameKey(String(name).replace(/\(.*?\)/g, ' ').split(',')[0]).split(' ');
  return words.filter((w) => !DESCRIPTORS.has(w)).join(' ');
}

export function indexPrices(data) {
  const index = new Map();
  for (const p of data?.items || []) {
    for (const n of [p.name, ...(p.aliases || [])]) index.set(nameKey(n), p);
  }
  return index;
}

/** The user's own price wins over the built-in one. */
export function findPrice(name, index, myPrices = {}) {
  const keys = [nameKey(name), plainKey(name)].filter(Boolean);
  for (const k of keys) if (Object.hasOwn(myPrices, k)) return { ...myPrices[k], mine: true };
  for (const k of keys) if (index.has(k)) return index.get(k);
  return null;
}

/** Estimated cost of one line, or null when it can't be worked out. */
export function estimateCost(item, price) {
  if (!price) return null;
  const { qty, unit } = item;
  const grams = () => {
    if (qty == null) return null;
    if (unit === 'g') return qty;
    if (unit === 'kg') return qty * 1000;
    if (unit === '') return price.eachG ? qty * price.eachG : null;
    return qty * ML[unit] * ((price.cupG || 250) / 250);
  };
  if (price.sold === 'kg') {
    const g = qty == null ? price.eachG : grams();
    return g ? (g / 1000) * price.price : null;
  }
  const { packQty, packUnit } = price;
  let packs;
  if (qty == null) packs = 1;
  else if (packUnit === '') {
    if (unit === '') packs = qty / packQty;
    else if (price.eachG) packs = grams() / price.eachG / packQty;
    else return null;
  } else if (unit === '' && !price.eachG) packs = qty; // "2 milk" means two bottles
  else if (packUnit === 'ml' || packUnit === 'L') {
    const ml = unit in ML ? qty * ML[unit] : grams(); // treats 1 g as 1 ml
    packs = ml / (packQty * ML[packUnit]);
  } else packs = grams() / (packQty * (packUnit === 'kg' ? 1000 : 1));
  return Math.max(1, Math.ceil(packs - 1e-9)) * price.price;
}

export function estimateTotal(items, index, myPrices) {
  let total = 0;
  const missing = [];
  for (const i of items) {
    const c = estimateCost(i, findPrice(i.name, index, myPrices));
    if (c == null) missing.push(i.name);
    else total += c;
  }
  return { total, missing };
}

// ---------- Sections and suggestions ----------

// For things without a built-in price, by the last word of the name.
const KEYWORDS = {
  Household: 'food litter detergent cleaner battery candle bleach polish softener bulb match freezer-bag bag',
  'Personal Care': 'nappy wipe razor vitamin moisturiser lotion tampon pad mouthwash floss cream-cleanser perfume bandaid tablet',
  Fish: 'squid calamari crab mussel oyster scallop cod snapper trout lobster',
  Meat: 'beef pork lamb veal duck turkey kebab rissole patty ribs rib fillet',
  Fruit: 'berry melon plum apricot cherry fig papaya grapefruit',
  Veg: 'salad herb sprout radish fennel turnip parsnip squash',
  Dairy: 'custard dip',
  Bakery: 'cake muffin donut doughnut loaf bun pastry crumpet',
  Frozen: 'pie nugget sorbet gelato',
  Tinned: 'soup',
  Asian: 'noodle dumpling wonton',
  Snacks: 'lolly nut pretzel bar chip',
  Pantry: 'sauce spice seasoning syrup powder juice water beer wine cordial stock gravy seed bean cereal spread dressing',
};
const KEYWORD_SECTION = new Map(Object.entries(KEYWORDS).flatMap(([s, words]) => words.split(' ').map((w) => [singular(w), s])));

/** The section the user saved for this item, if any. */
export function savedSection(name, mySections = {}) {
  const key = [nameKey(name), plainKey(name)].find((k) => k && Object.hasOwn(mySections, k));
  return key == null ? null : mySections[key];
}

/** The section of the matching built-in item, if any. */
export const builtInSection = (name, index) =>
  (index.get(nameKey(name)) || index.get(plainKey(name)))?.section ?? null;

/** Best guess for any name: saved choice, built-in item, then similar names. Falls back to Other. */
export function sectionFor(name, index, mySections) {
  const known = savedSection(name, mySections) || builtInSection(name, index);
  if (known) return known;
  const words = plainKey(name).split(' ').filter(Boolean);
  if (words[0] === 'frozen') return 'Frozen';
  if (['tinned', 'canned', 'tin', 'can'].includes(words[0])) return 'Tinned';
  // "Smoked cheddar cheese" ends like "cheddar cheese".
  for (let i = 1; i < words.length; i++) {
    const p = index.get(words.slice(i).join(' '));
    if (p) return p.section;
  }
  const byWord = KEYWORD_SECTION.get(words.at(-1));
  if (byWord) return byWord;
  // "Chicken kiev" starts like "chicken".
  for (let i = words.length - 1; i > 0; i--) {
    const p = index.get(words.slice(0, i).join(' '));
    if (p) return p.section;
  }
  return OTHER;
}

/** Names to offer while typing. The user's own past items come first, then built-in ones. */
export function suggest(typed, index, history = [], limit = 6) {
  const q = typed.toLowerCase().trim().replace(/\s+/g, ' ');
  if (!q) return [];
  const rank = (name) => {
    const n = name.toLowerCase();
    return n.startsWith(q) ? 0 : n.split(/[\s(-]+/).some((_, i, w) => i && w.slice(i).join(' ').startsWith(q)) ? 1 : null;
  };
  const found = [];
  const offer = (name, order, alias) => {
    const r = rank(alias || name);
    if (r != null) found.push({ name, alias, score: r * 10 + order });
  };
  for (const name of history) offer(name, 0);
  for (const p of new Set(index.values())) {
    offer(p.name, 1);
    for (const a of p.aliases || []) offer(p.name, 2, a);
  }
  found.sort((a, b) => a.score - b.score); // stable, so recent items stay first
  const seen = new Set();
  const out = found.filter((s) => {
    const k = nameKey(s.name);
    return !seen.has(k) && seen.add(k);
  }).slice(0, limit);
  return out.length === 1 && out[0].name.toLowerCase() === q ? [] : out;
}

/** Puts names at the front of the history, without repeats. */
export function remember(history, names, max = 300) {
  const seen = new Set();
  return [...names, ...history].filter((n) => {
    const k = nameKey(n);
    return k && !seen.has(k) && seen.add(k);
  }).slice(0, max);
}

const positive = (n) => typeof n === 'number' && Number.isFinite(n) && n > 0;
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));

export function priceProblem(p) {
  if (!positive(p?.price) || p.price > 1000) return 'price must be a number between 0 and 1000';
  if (p.sold !== 'kg' && p.sold !== 'pack') return 'sold must be "kg" or "pack"';
  if (p.sold === 'pack' && !positive(p.packQty)) return 'packQty must be above 0';
  if (p.sold === 'pack' && !['', 'g', 'kg', 'ml', 'L'].includes(p.packUnit)) return 'packUnit is not valid';
  for (const k of ['eachG', 'cupG']) if (p[k] !== undefined && !positive(p[k])) return `${k} must be above 0`;
  return null;
}

/** Problems with the whole price file. Empty when it is fine. */
export function priceFileProblems(data) {
  if (!data || !isDate(data.updated) || !Array.isArray(data.items) || !data.items.length) {
    return ['File needs an "updated" date and a list of "items"'];
  }
  const out = [];
  const seen = new Map();
  for (const p of data.items) {
    if (typeof p?.name !== 'string' || !p.name.trim()) { out.push('An item has no name'); continue; }
    const problem = priceProblem(p);
    if (!SECTIONS.includes(p.section)) out.push(`${p.name}: section is not one of the app's sections`);
    if (problem) out.push(`${p.name}: ${problem}`);
    if (typeof p.source !== 'string' || !p.source) out.push(`${p.name}: no source`);
    if (!isDate(p.checked)) out.push(`${p.name}: checked must be a date`);
    if (p.aliases !== undefined && !(Array.isArray(p.aliases) && p.aliases.every((a) => typeof a === 'string'))) {
      out.push(`${p.name}: aliases must be a list of names`);
      continue;
    }
    for (const n of [p.name, ...(p.aliases || [])]) {
      const k = nameKey(n);
      if (seen.has(k)) out.push(`${p.name}: "${n}" is already used by ${seen.get(k)}`);
      seen.set(k, p.name);
    }
  }
  return out;
}

/** Rules for an update: same items and packs; prices move by more than 5% and at most 50%, with a source. */
export function priceUpdateProblems(before, after) {
  const out = [];
  const next = new Map(after.items.map((p) => [p.name, p]));
  const rest = ({ price, source, checked, ...keep }) => JSON.stringify(keep);
  if (after.items.length !== before.items.length) out.push('Items were added or removed');
  for (const old of before.items) {
    const now = next.get(old.name);
    if (!now) { out.push(`${old.name}: missing`); continue; }
    if (rest(old) !== rest(now)) out.push(`${old.name}: only price, source and checked may change`);
    if (old.price === now.price) continue;
    const move = Math.abs(now.price - old.price) / old.price;
    if (move <= 0.05) out.push(`${old.name}: moved ${(move * 100).toFixed(1)}%, which is not more than 5%`);
    if (move > 0.5) out.push(`${old.name}: moved ${(move * 100).toFixed(0)}%, which is over 50%`);
    if (!/^https?:\/\//.test(now.source)) out.push(`${old.name}: a changed price needs a web source`);
    if (!(now.checked >= old.checked && now.checked <= after.updated)) out.push(`${old.name}: checked date is wrong`);
  }
  return out;
}
