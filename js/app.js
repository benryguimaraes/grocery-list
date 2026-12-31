// Screens and interaction. All user and pasted text goes in as text, never as HTML.
import {
  UNITS, OTHER, allSections, newId, nameKey, plainKey, parseQty, formatNumber, formatQty, formatMoney,
  addToList, groupItems, indexPrices, findPrice, estimateCost, estimateTotal, priceFileProblems,
  recipeParts, linkableRecipes, removeRecipe,
  sectionFor, savedSection, builtInSection, suggest, remember,
} from './logic.js';
import { load, save, getPhoto, savePhoto, shrinkPhoto, dropUnusedPhotos } from './store.js';
import { buildRequest, readReply, safeLink, SAMPLE_TEXT, SAMPLE_REPLY } from './import.js';

const $ = (id) => document.getElementById(id);
const loaded = load();
let state = loaded.state;
let tab = 'List';
let prices = new Map();
let pricesUpdated = '';
let justAdded = null; // id of the line to confirm under the add form

// ---------- Helpers ----------

function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k in el && k !== 'list') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...children.flat().filter((c) => c != null && c !== false));
  return el;
}

const button = (label, onclick, cls = '', extra = {}) =>
  h('button', { type: 'button', class: cls, onclick, ...extra }, label);

const field = (label, control) => h('label', {}, h('span', {}, label), control);

function notice(message) {
  $('notice').textContent = message;
  $('notice').hidden = !message;
}

let toastTimer;
function hideToast() {
  clearTimeout(toastTimer);
  $('toast').hidden = true;
}
function toast(message, undo) {
  hideToast();
  $('toast').replaceChildren(h('span', {}, message), undo ? button('Undo', undo) : '');
  $('toast').hidden = false;
  toastTimer = setTimeout(hideToast, undo ? 8000 : 4000);
}

/** Applies a change, saves it and redraws. */
function commit(change, message, canUndo = false) {
  hideToast(); // an older Undo would discard this newer change
  justAdded = null;
  const before = state;
  state = { ...state, ...change };
  store();
  render();
  if (message) {
    toast(message, canUndo && (() => {
      hideToast();
      state = before;
      store();
      render();
    }));
  }
}

function store() {
  notice(save(state) ? '' : 'Your last change could not be saved. Your phone may be out of storage.');
}

/** Saves a change without redrawing, so whatever is being typed is kept. */
function saveQuietly(change) {
  hideToast(); // an older Undo would discard this newer change
  state = { ...state, ...change };
  store();
}

const autoSection = (name) => {
  const s = sectionFor(name, prices, state.mySections);
  return allSections(state.customSections).includes(s) ? s : OTHER;
};

/** Opens a sheet. `build(close)` returns its contents. */
function sheet(build, { full = false, onclose } = {}) {
  const el = h('dialog', { class: full ? 'full' : 'sheet' });
  const close = () => el.close();
  el.append(h('div', { class: 'inside stack', tabIndex: -1, autofocus: true }, build(close)));
  el.addEventListener('close', () => {
    el.remove();
    document.body.classList.toggle('locked', !!document.querySelector('dialog'));
    onclose?.();
  });
  document.body.append(el);
  document.body.classList.add('locked');
  el.showModal();
  return el;
}

const sheetHead = (title, close, label = 'Close') =>
  h('div', { class: 'head' }, h('h2', {}, title), button(label, close, 'plain'));

const unitSelect = (value) => {
  const el = h('select', { 'aria-label': 'Unit' }, UNITS.map((u) => h('option', { value: u }, u || 'unit')));
  el.value = value;
  return el;
};

const qtyInput = (qty, placeholder = '') => h('input', {
  type: 'text', inputMode: 'decimal', autocomplete: 'off', 'aria-label': 'Quantity',
  placeholder, value: qty == null ? '' : formatNumber(qty),
});

/** Reads a quantity box, keeping the full precision of a value that wasn't touched. */
function readQty(input, original = null) {
  if (original != null && input.value === formatNumber(original)) return original;
  return parseQty(input.value);
}
const BAD_QTY = 'Enter the quantity as a number above 0, such as 2 or 0.5.';

function sectionSelect(value) {
  const NEW = '\u0000new';
  const el = h('select', { 'aria-label': 'Section' });
  let last = value;
  const fill = (chosen) => {
    const names = allSections(state.customSections);
    last = names.includes(chosen) ? chosen : OTHER;
    el.replaceChildren(...names.map((s) => h('option', { value: s }, s)), h('option', { value: NEW }, 'Add section…'));
    el.value = last;
  };
  el.addEventListener('change', () => {
    if (el.value !== NEW) { last = el.value; return; }
    el.value = last;
    askSection((name) => { fill(name); el.dispatchEvent(new Event('change')); });
  });
  fill(value);
  el.choose = fill; // sets the section without counting as the user's choice
  return el;
}

function askSection(done) {
  sheet((close) => {
    const name = h('input', { type: 'text', maxLength: 40, autocomplete: 'off' });
    const error = h('p', { class: 'error', role: 'alert' });
    const submit = (e) => {
      e.preventDefault();
      const value = name.value.trim().replace(/\s+/g, ' ');
      if (!value) { error.textContent = 'Enter a section name.'; return; }
      if (allSections(state.customSections).some((s) => s.toLowerCase() === value.toLowerCase())) {
        error.textContent = 'That section already exists.';
        return;
      }
      saveQuietly({ customSections: [...state.customSections, value] });
      close();
      done(value);
    };
    return [sheetHead('Add section', close, 'Cancel'),
      h('form', { class: 'stack', onsubmit: submit }, field('Section name', name), error, h('button', { class: 'main' }, 'Add section'))];
  });
}

// ---------- List ----------

function listView() {
  const name = h('input', { type: 'text', placeholder: 'Add an item', 'aria-label': 'Item name', maxLength: 120, autocomplete: 'off', enterKeyHint: 'done' });
  const qty = qtyInput(null, 'Qty 1');
  const unit = unitSelect('');
  const error = h('p', { class: 'error', role: 'alert' });
  const options = suggestionList(name, () => qty.focus());
  const add = (e) => {
    e.preventDefault();
    if (!name.value.trim()) { error.textContent = 'Enter an item name.'; name.focus(); return; }
    const amount = readQty(qty) ?? (unit.value ? NaN : 1);
    if (Number.isNaN(amount)) { error.textContent = BAD_QTY; qty.focus(); return; }
    const entry = { name: name.value.trim(), qty: amount, unit: unit.value, section: autoSection(name.value) };
    const items = addToList(state.items, entry);
    const line = items.find((i) => !state.items.includes(i)); // new, or changed by combining
    commit({ items, history: remember(state.history, [entry.name]) });
    justAdded = line.id;
    render();
    document.querySelector('.add input')?.focus();
  };

  const groups = groupItems(state.items, state.customSections);
  const checked = state.items.some((i) => i.checked);
  const added = state.items.find((i) => i.id === justAdded);
  return [
    h('div', { class: 'head' }, h('h1', {}, 'Groceries'),
      checked && button('Clear checked', () => commit({ items: state.items.filter((i) => !i.checked) }, 'Checked items cleared', true), 'plain')),
    h('form', { class: 'add', onsubmit: add },
      h('div', { class: 'name' }, name, h('button', { class: 'main' }, 'Add'), options), qty, unit, error,
      added && h('p', { class: 'added', role: 'status' }, h('span', {}, `${added.name} is in ${added.section}.`),
        button('Change section', () => editItem(added), 'plain'))),
    state.items.length ? totalBox() : h('p', { class: 'empty' }, 'Your list is empty. Add an item above, or add a recipe\'s ingredients from Recipes.'),
    groups.map((g) => h('section', { class: 'group' }, h('h2', {}, g.section), h('ul', { class: 'lines' }, g.items.map(itemRow)))),
  ];
}

/** The drop-down under the item name. Tap a suggestion, or use the arrow keys and Enter. */
function suggestionList(input, onpick) {
  const list = h('ul', { class: 'suggest', id: 'suggestions', role: 'listbox', 'aria-label': 'Suggestions', hidden: true });
  let found = [];
  let active = -1;
  for (const [k, v] of Object.entries({ role: 'combobox', 'aria-autocomplete': 'list', 'aria-controls': 'suggestions', 'aria-expanded': 'false' })) input.setAttribute(k, v);
  const mark = () => {
    [...list.children].forEach((li, i) => li.setAttribute('aria-selected', i === active));
    if (active >= 0) input.setAttribute('aria-activedescendant', `suggestion-${active}`);
    else input.removeAttribute('aria-activedescendant');
  };
  const show = (next) => {
    found = next;
    active = -1;
    list.replaceChildren(...found.map((s, i) => h('li', { id: `suggestion-${i}`, role: 'option', onclick: () => pick(i) },
      h('span', {}, s.name, s.alias ? h('small', {}, ` (${s.alias})`) : ''), h('small', {}, autoSection(s.name)))));
    list.hidden = !found.length;
    input.setAttribute('aria-expanded', String(!list.hidden));
    mark();
  };
  const pick = (i) => {
    input.value = found[i].name;
    show([]);
    onpick();
  };
  list.addEventListener('mousedown', (e) => e.preventDefault()); // keeps the box focused until the tap lands
  input.addEventListener('input', () => show(suggest(input.value, prices, state.history)));
  input.addEventListener('focus', () => show(suggest(input.value, prices, state.history)));
  input.addEventListener('blur', () => show([]));
  input.addEventListener('keydown', (e) => {
    if (!found.length) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const step = e.key === 'ArrowDown' ? 1 : -1;
      active = active < 0 && step < 0 ? found.length - 1 : (active + step + found.length) % found.length;
      mark();
    } else if (e.key === 'Enter' && active >= 0) {
      e.preventDefault();
      pick(active);
    } else if (e.key === 'Escape') show([]);
  });
  return list;
}

const niceDate = (d) => new Date(d + 'T00:00').toLocaleDateString('en-AU', { day: 'numeric', month: 'long', year: 'numeric' });

function totalBox() {
  const { total, missing } = estimateTotal(state.items, prices, state.myPrices);
  return h('div', { class: 'total' },
    h('div', { class: 'line' }, h('span', {}, 'Estimated total'), h('strong', {}, formatMoney(total))),
    missing.length > 0 && h('p', {}, `Not included: ${missing.join(', ')}`),
    h('p', {}, pricesUpdated ? `Rough prices from ${niceDate(pricesUpdated)}. Specials not included.` : 'Built-in prices are not available yet.'));
}

function itemRow(item) {
  const cost = estimateCost(item, findPrice(item.name, prices, state.myPrices));
  const amount = formatQty(item.qty, item.unit);
  return h('li', { class: item.checked ? 'done' : '' },
    h('label', { class: 'tick' }, h('input', {
      type: 'checkbox', checked: item.checked, 'aria-label': item.name,
      onchange: () => commit({ items: state.items.map((i) => (i.id === item.id ? { ...i, checked: !i.checked } : i)) }),
    })),
    button([item.name, amount && h('small', {}, amount)], () => editItem(item), 'text'),
    button(cost == null ? 'Add price' : formatMoney(cost), () => editPrice(item), cost == null ? 'price none' : 'price',
      { 'aria-label': cost == null ? `Add price for ${item.name}` : `Price of ${item.name}, ${formatMoney(cost)}` }),
    button('×', () => commit({ items: state.items.filter((i) => i.id !== item.id) }, `${item.name} deleted`, true), 'del', { 'aria-label': `Delete ${item.name}` }));
}

function editItem(item) {
  sheet((close) => {
    const name = h('input', { type: 'text', value: item.name, maxLength: 120, autocomplete: 'off' });
    const qty = qtyInput(item.qty);
    const unit = unitSelect(item.unit);
    const section = sectionSelect(item.section);
    const always = h('input', { type: 'checkbox', checked: true });
    const alwaysText = h('span', {});
    const alwaysRow = h('label', { class: 'check' }, always, alwaysText);
    const offer = () => {
      const title = name.value.trim();
      alwaysRow.hidden = !title || section.value === autoSection(title);
      alwaysText.textContent = `Always put ${title} in ${section.value}`;
    };
    let chosen = false;
    section.addEventListener('change', () => { chosen = true; offer(); });
    name.addEventListener('input', () => {
      if (!chosen) section.choose(nameKey(name.value) === nameKey(item.name) ? item.section : autoSection(name.value));
      offer();
    });
    offer();
    const error = h('p', { class: 'error', role: 'alert' });
    const submit = (e) => {
      e.preventDefault();
      if (!name.value.trim()) { error.textContent = 'Enter an item name.'; return; }
      const amount = readQty(qty, item.qty);
      if (Number.isNaN(amount) || (amount == null && unit.value)) { error.textContent = BAD_QTY; return; }
      const change = { name: name.value.trim(), qty: amount, unit: unit.value, section: section.value };
      const keep = !alwaysRow.hidden && always.checked;
      const key = nameKey(change.name);
      close();
      commit({
        items: state.items.map((i) => (i.id === item.id ? { ...i, ...change }
          : keep && nameKey(i.name) === key ? { ...i, section: change.section } : i)),
        mySections: keep ? { ...state.mySections, [key]: change.section } : state.mySections,
        history: remember(state.history, [change.name]),
      }, keep && `${change.name} will always go in ${change.section}`);
    };
    return [sheetHead('Edit item', close, 'Cancel'), h('form', { class: 'stack', onsubmit: submit },
      field('Name', name), h('div', { class: 'row' }, field('Quantity', qty), field('Unit', unit)),
      field('Section', section), alwaysRow, error, h('button', { class: 'main' }, 'Save'))];
  });
}

function editPrice(item) {
  const now = findPrice(item.name, prices, state.myPrices);
  sheet((close) => {
    const start = now || { price: null, sold: 'pack', packQty: item.unit ? null : 1, packUnit: ['kg', 'g', 'ml', 'L'].includes(item.unit) ? item.unit : '' };
    const price = h('input', { type: 'text', inputMode: 'decimal', autocomplete: 'off', value: start.price == null ? '' : start.price.toFixed(2) });
    const sold = h('select', {}, h('option', { value: 'pack' }, 'A pack or each'), h('option', { value: 'kg' }, 'Loose, per kg'));
    sold.value = start.sold;
    const packQty = qtyInput(start.packQty);
    const packUnit = h('select', { 'aria-label': 'Pack unit' }, [['', 'items'], 'g', 'kg', 'ml', 'L'].map((u) => h('option', { value: [u].flat()[0] }, [u].flat().at(-1))));
    packUnit.value = start.packUnit ?? '';
    const eachG = qtyInput(start.eachG);
    const pack = h('div', { class: 'row' }, field('Pack size', packQty), field('Unit', packUnit));
    const each = field('Weight of one, in g (if you count them)', eachG);
    const show = () => { pack.hidden = sold.value === 'kg'; each.hidden = sold.value !== 'kg'; };
    sold.addEventListener('change', show);
    show();
    const error = h('p', { class: 'error', role: 'alert' });
    const submit = (e) => {
      e.preventDefault();
      const cost = parseQty(price.value.replace('$', ''));
      if (!cost || cost > 1000) { error.textContent = 'Enter a price between $0 and $1000.'; return; }
      const mine = { price: cost, sold: sold.value };
      if (now?.cupG) mine.cupG = now.cupG;
      if (sold.value === 'pack') {
        const size = readQty(packQty, start.packQty);
        if (!size) { error.textContent = 'Enter the pack size, such as 500 g or 1 item.'; return; }
        Object.assign(mine, { packQty: size, packUnit: packUnit.value });
        if (now?.eachG) mine.eachG = now.eachG;
      } else {
        const weight = readQty(eachG, start.eachG);
        if (Number.isNaN(weight)) { error.textContent = 'Enter the weight of one as a number, or leave it blank.'; return; }
        if (weight) mine.eachG = weight;
      }
      if (estimateCost(item, mine) == null) {
        error.textContent = sold.value === 'kg'
          ? 'Your list counts this item, so enter the weight of one.'
          : `Your list has ${formatQty(item.qty, item.unit)}, so give the pack size as a weight or volume.`;
        return;
      }
      close();
      commit({ myPrices: { ...state.myPrices, [nameKey(item.name)]: mine } }, 'Price saved');
    };
    const reset = () => {
      const rest = { ...state.myPrices };
      delete rest[nameKey(item.name)];
      delete rest[plainKey(item.name)];
      close();
      commit({ myPrices: rest }, 'Your price was removed');
    };
    return [sheetHead(`Price of ${item.name}`, close, 'Cancel'),
      h('p', { class: 'soft' }, !now ? 'This item has no built-in price.' : now.mine ? 'You set this price.' : /^http/.test(now.source) ? `Regular price seen on ${niceDate(now.checked)}, not a live price.` : 'This is a rough estimate that hasn\'t been checked.'),
      h('form', { class: 'stack', onsubmit: submit }, field('Price ($)', price), field('Sold as', sold), pack, each, error,
        h('div', { class: 'row' }, h('button', { class: 'main' }, 'Save my price'), now?.mine && button('Remove my price', reset, 'danger')))];
  });
}

// ---------- Recipes ----------

function recipesView() {
  const sorted = [...state.recipes].sort((a, b) => a.name.localeCompare(b.name));
  return [
    h('div', { class: 'head' }, h('h1', {}, 'Recipes')),
    h('div', { class: 'row' }, button('Import with Claude', () => openImport(), 'main'), button('Type it in', () => recipeForm())),
    h('div', { class: 'cards section' }, sorted.length
      ? sorted.map((r) => button([h('strong', {}, r.name), h('span', { class: 'soft' }, `Serves ${formatNumber(r.serves)} · ${r.ingredients.length} ingredient${r.ingredients.length === 1 ? '' : 's'}${r.uses?.length ? ` · ${r.uses.length} linked` : ''}`)], () => showRecipe(r.id), 'card'))
      : h('p', { class: 'empty' }, 'No recipes yet. Import one or type it in, then add its ingredients to your list for any number of serves.')),
  ];
}

function photoImage(id) {
  const img = h('img', { class: 'photo', alt: '', hidden: true });
  if (id) {
    getPhoto(id).then((blob) => {
      if (!blob) return;
      img.src = URL.createObjectURL(blob);
      img.onload = () => URL.revokeObjectURL(img.src);
      img.hidden = false;
    }).catch(() => {});
  }
  return img;
}

const servesText = (n) => `${formatNumber(n)} serve${n === 1 ? '' : 's'}`;
const closeAll = () => document.querySelectorAll('dialog').forEach((d) => d.close());
const amountRow = (i) => h('li', {}, h('span', {}, i.name), h('span', { class: 'amount' }, formatQty(i.qty, i.unit)));

function showRecipe(id) {
  const r = state.recipes.find((x) => x.id === id);
  if (!r) return;
  const linked = (r.uses || []).map((u) => ({ ...u, recipe: state.recipes.find((x) => x.id === u.id) })).filter((u) => u.recipe);
  // A linked recipe opens on top, so closing it comes back here. Anything that changes data closes both.
  sheet((close) => [
    sheetHead(r.name, close),
    photoImage(r.photoId),
    h('div', { class: 'row' }, button('Add to list', () => { closeAll(); addRecipe(r); }, 'main'), button('Edit', () => { closeAll(); recipeForm(r); })),
    h('div', {}, h('h3', {}, `Ingredients for ${servesText(r.serves)}`), h('ul', { class: 'plainlist' }, r.ingredients.map(amountRow))),
    linked.length > 0 && h('div', {}, h('h3', {}, 'Linked recipes'), h('div', { class: 'cards' }, linked.map((u) =>
      button([h('strong', {}, u.recipe.name), h('span', { class: 'soft' }, `Uses ${servesText(u.serves)}`)], () => showRecipe(u.id), 'card')))),
    r.ratio && h('div', {}, h('h3', {}, 'Ratio'), h('p', { class: 'pre' }, r.ratio)),
    r.steps && h('div', {}, h('h3', {}, 'Steps'), h('p', { class: 'pre' }, r.steps)),
    r.link && h('p', {}, h('a', { href: r.link, target: '_blank', rel: 'noopener noreferrer' }, 'Open recipe web page')),
    button('Delete recipe', () => {
      const users = state.recipes.filter((x) => x.uses?.some((u) => u.id === id)).map((x) => x.name);
      closeAll();
      commit({ recipes: removeRecipe(id, state.recipes) }, `${r.name} deleted${users.length ? ` and unlinked from ${users.join(', ')}` : ''}`, true);
    }, 'danger'),
  ], { full: true });
}

function addRecipe(r) {
  sheet((close) => {
    const serves = h('input', { type: 'text', inputMode: 'decimal', value: formatNumber(r.serves), 'aria-label': 'Serves to make', autocomplete: 'off' });
    // Tap water isn't something to buy.
    const water = ['water', 'tap water', 'warm water', 'hot water', 'cold water', 'boiling water'];
    const parts = (n) => recipeParts(r, n, state.recipes);
    const all = parts(r.serves);
    // Nor is a sauce whose own ingredients are being added.
    const made = all.slice(1).map((p) => plainKey(p.recipe.name));
    const wanted = all.map((p) => p.ingredients.map((i) => !water.includes(nameKey(i.name)) && !made.includes(plainKey(i.name))));
    const initial = wanted.map((w) => [...w]);
    const under = (k) => all.map((p, j) => j).filter((j) => all[k].path.every((id, d) => all[j].path[d] === id));
    const list = h('ul', { class: 'plainlist' });
    const error = h('p', { class: 'error', role: 'alert' });
    const go = h('button', { type: 'button', class: 'main' });
    const count = () => {
      const n = wanted.flat().filter(Boolean).length;
      go.textContent = n ? `Add ${n} item${n === 1 ? '' : 's'} to list` : 'Nothing ticked';
      go.disabled = !n || !!error.textContent;
    };
    const draw = () => {
      const n = readQty(serves, r.serves);
      error.textContent = n ? '' : 'Enter how many serves to make.';
      if (n) {
        list.replaceChildren(...parts(n).flatMap((p, j) => [
          j > 0 && h('li', { class: 'part' }, h('label', { class: 'check' },
            h('input', { type: 'checkbox', checked: under(j).some((x) => wanted[x].some(Boolean)), onchange: (e) => {
              for (const x of under(j)) wanted[x] = initial[x].map((on) => e.target.checked && on);
              draw();
            } }),
            h('span', {}, h('strong', {}, p.recipe.name)), h('b', { class: 'amount' }, servesText(p.serves)))),
          ...p.ingredients.map((i, k) => h('li', { class: j > 0 ? 'inner' : '' }, h('label', { class: 'check' },
            h('input', { type: 'checkbox', checked: wanted[j][k], onchange: (e) => { wanted[j][k] = e.target.checked; draw(); } }),
            h('span', {}, i.name), h('b', { class: 'amount' }, formatQty(i.qty, i.unit))))),
        ].filter(Boolean)));
      }
      count();
    };
    const nudge = (by) => {
      const n = readQty(serves, r.serves) || r.serves;
      const next = by > 0 ? Math.floor(n) + 1 : Math.ceil(n) - 1;
      if (next >= 1) { serves.value = String(next); draw(); }
    };
    serves.addEventListener('input', draw);
    go.addEventListener('click', () => {
      const chosen = parts(readQty(serves, r.serves)).flatMap((p, j) => p.ingredients.filter((_, k) => wanted[j][k]))
        .map((i) => ({ ...i, section: savedSection(i.name, state.mySections) || i.section }));
      close();
      tab = 'List';
      commit({ items: chosen.reduce(addToList, state.items) }, `Added from ${r.name}`, true);
      scrollTo(0, 0);
    });
    draw();
    return [sheetHead(`Add ${r.name}`, close, 'Cancel'),
      h('p', { class: 'soft' }, `The recipe serves ${formatNumber(r.serves)}. Untick anything you already have.${all.length > 1 ? ' Untick a linked recipe to leave all of it out.' : ''}`),
      field('Serves to make', h('div', { class: 'stepper' },
        button('−', () => nudge(-1), '', { 'aria-label': 'Fewer serves' }), serves, button('+', () => nudge(1), '', { 'aria-label': 'More serves' }))),
      error, list, go];
  });
}

/** Add or edit a recipe. `opts.imported` is a recipe read from Claude's reply, not saved yet. */
function recipeForm(existing, { imported, notes = [], practice = false } = {}) {
  const r = existing || imported || { name: '', serves: null, ingredients: [], ratio: '', steps: '', link: '', photoId: '' };
  let photoId = r.photoId;
  let newPhoto = null;
  let rows = [];
  let saved = false;

  sheet((close) => {
    const name = h('input', { type: 'text', value: r.name, maxLength: 120, autocomplete: 'off' });
    const serves = h('input', { type: 'text', inputMode: 'decimal', value: r.serves ? formatNumber(r.serves) : '', autocomplete: 'off' });
    const ratio = h('textarea', { value: r.ratio, rows: 2, placeholder: '1 cup water : 1 cup vinegar : 1 tbs sugar' });
    const steps = h('textarea', { value: r.steps, rows: 6 });
    const link = h('input', { type: 'url', value: r.link, autocomplete: 'off', placeholder: 'https://' });
    const error = h('p', { class: 'error', role: 'alert' });
    const list = h('div', {});

    const addRow = (i = {}, focus = false) => {
      const row = {
        original: i.qty ?? null,
        name: h('input', { type: 'text', value: i.name || '', placeholder: 'Ingredient', 'aria-label': 'Ingredient', maxLength: 120, autocomplete: 'off' }),
        qty: qtyInput(i.qty, 'Qty'),
        unit: unitSelect(i.unit || ''),
        section: sectionSelect(i.section || OTHER),
        chosen: false,
      };
      row.section.addEventListener('change', () => { row.chosen = true; });
      row.name.addEventListener('input', () => { if (!row.chosen) row.section.choose(autoSection(row.name.value)); });
      row.el = h('div', { class: 'ing' }, h('div', { class: 'name' }, row.name,
        button('×', () => { rows = rows.filter((x) => x !== row); row.el.remove(); }, 'del', { 'aria-label': 'Remove ingredient' })),
      row.qty, row.unit, row.section);
      rows.push(row);
      list.append(row.el);
      if (focus) row.name.focus();
    };
    r.ingredients.forEach((i) => addRow(i));
    if (!rows.length) addRow();

    let links = [];
    const linkList = h('div', {});
    const choices = linkableRecipes(existing?.id, state.recipes).sort((a, b) => a.name.localeCompare(b.name));
    const picker = h('select', { 'aria-label': 'Link a recipe', onchange: () => {
      const other = choices.find((x) => x.id === picker.value);
      if (other) addLink(other, readQty(serves, r.serves) || other.serves, true);
    } });
    const drawPicker = () => {
      const left = choices.filter((x) => !links.some((l) => l.id === x.id));
      picker.replaceChildren(h('option', { value: '' }, 'Link a recipe…'), ...left.map((x) => h('option', { value: x.id }, x.name)));
      picker.value = '';
      picker.hidden = !left.length;
    };
    const addLink = (other, amount, follow = false) => {
      const row = { id: other.id, name: other.name, original: amount, follow, qty: qtyInput(amount) };
      row.qty.setAttribute('aria-label', `Serves of ${other.name} used`);
      row.qty.addEventListener('input', () => { row.follow = false; });
      row.el = h('div', { class: 'ing linked' }, h('div', { class: 'name' }, h('strong', {}, other.name),
        button('×', () => { links = links.filter((x) => x !== row); row.el.remove(); drawPicker(); }, 'del', { 'aria-label': `Unlink ${other.name}` })),
      h('label', { class: 'uses' }, h('span', {}, `Serves used (it makes ${formatNumber(other.serves)})`), row.qty));
      links.push(row);
      linkList.append(row.el);
      drawPicker();
    };
    // Until its amount is changed, a new link uses as many serves as this recipe makes.
    serves.addEventListener('input', () => {
      const n = readQty(serves, r.serves);
      for (const l of links) if (l.follow && n) { l.original = n; l.qty.value = formatNumber(n); }
    });
    for (const u of r.uses || []) {
      const other = state.recipes.find((x) => x.id === u.id);
      if (other) addLink(other, u.serves);
    }
    drawPicker();

    const picture = h('div', {});
    const removePhoto = button('Remove photo', () => { photoId = ''; newPhoto = null; drawPhoto(); }, 'plain danger');
    const drawPhoto = () => {
      const img = photoImage(photoId);
      if (newPhoto) {
        img.src = URL.createObjectURL(newPhoto);
        img.hidden = false;
      }
      picture.replaceChildren(img);
      removePhoto.hidden = !photoId && !newPhoto;
    };
    const file = h('input', {
      type: 'file', accept: 'image/*',
      onchange: async () => {
        if (!file.files[0]) return;
        try {
          newPhoto = await shrinkPhoto(file.files[0]);
          error.textContent = '';
          drawPhoto();
        } catch { error.textContent = 'That photo could not be opened. Try another one.'; }
        file.value = '';
      },
    });
    drawPhoto();

    const fail = (message, el) => { error.textContent = message; el?.focus(); };
    const submit = async (e) => {
      e.preventDefault();
      if (saved) return;
      if (!name.value.trim()) return fail('Enter a recipe name.', name);
      const n = readQty(serves, r.serves);
      if (!n) return fail('Enter how many the recipe serves.', serves);
      const ingredients = [];
      const mySections = { ...state.mySections };
      for (const row of rows) {
        const amount = readQty(row.qty, row.original);
        if (!row.name.value.trim()) {
          if (row.qty.value.trim()) return fail('Enter the ingredient\'s name.', row.name);
          continue;
        }
        if (Number.isNaN(amount) || (amount == null && row.unit.value)) return fail(`${row.name.value.trim()}: ${BAD_QTY}`, row.qty);
        ingredients.push({ name: row.name.value.trim(), qty: amount, unit: row.unit.value, section: row.section.value });
        if (row.chosen && row.section.value !== autoSection(row.name.value)) mySections[nameKey(row.name.value)] = row.section.value;
      }
      const uses = [];
      for (const l of links) {
        const amount = readQty(l.qty, l.original);
        if (!amount) return fail(`Enter how many serves of ${l.name} this recipe uses.`, l.qty);
        uses.push({ id: l.id, serves: amount });
      }
      if (!ingredients.length && !uses.length) return fail('Add at least one ingredient.', rows[0]?.name);
      const web = safeLink(link.value);
      if (link.value.trim() && !web) return fail('Enter the full web address, starting with https://', link);
      saved = true;
      if (newPhoto) {
        try { photoId = await savePhoto(newPhoto); } catch {
          saved = false;
          return fail('The photo could not be saved. Remove it, or free up space on your phone.');
        }
      }
      const recipe = { id: existing?.id || newId(), name: name.value.trim(), serves: n, ingredients, uses, ratio: ratio.value.trim(), steps: steps.value.trim(), link: web, photoId };
      close();
      tab = 'Recipes';
      commit({
        recipes: existing ? state.recipes.map((x) => (x.id === existing.id ? recipe : x)) : [...state.recipes, recipe],
        draft: imported ? null : state.draft,
        mySections,
        history: remember(state.history, ingredients.map((i) => i.name)),
      }, 'Recipe saved');
    };

    return [
      sheetHead(existing ? 'Edit recipe' : imported ? 'Check the recipe' : 'New recipe', close, practice ? 'Discard sample' : 'Cancel'),
      practice && h('p', { class: 'soft' }, 'This is how an imported recipe looks. Fix anything that\'s wrong, then save. You can discard this sample.'),
      notes.length > 0 && h('ul', { class: 'notes' }, notes.map((t) => h('li', {}, t))),
      h('form', { class: 'stack', noValidate: true, onsubmit: submit },
        h('div', { class: 'row' }, field('Name', name), h('div', { class: 'fixed serves' }, field('Serves', serves))),
        h('h3', {}, 'Ingredients'), h('p', { class: 'soft' }, 'Sections fill in by themselves. If you change one, the app remembers it.'), list, button('Add ingredient', () => addRow({}, true)),
        h('h3', {}, 'Linked recipes (optional)'),
        h('p', { class: 'soft' }, choices.length
          ? 'Link a sauce or side you have saved. Its ingredients are added to your list too, so you don\'t need to enter them above.'
          : 'Save a sauce or side as its own recipe first. Then you can link it here.'),
        linkList, picker,
        field('Ratio (optional)', ratio), field('Cooking steps (optional)', steps), field('Web link (optional)', link),
        h('div', {}, field('Photo (optional)', file), picture, removePhoto),
        error, h('button', { class: 'main' }, practice ? 'Keep sample recipe' : 'Save recipe')),
    ];
  }, {
    full: true,
    onclose: () => {
      if (saved || !imported) return;
      if (practice) commit({ draft: null });
      else openImport(); // back to the pasted text, so nothing is lost
    },
  });
}

// ---------- Import with Claude ----------

async function copyText(value) {
  try {
    await navigator.clipboard.writeText(value);
    return true;
  } catch { return false; }
}

function openImport(practice = false) {
  // The draft is saved as you go, because iOS may close this app while you are in the Claude app.
  const setDraft = (change) => saveQuietly({ draft: { ...state.draft, ...change } });
  if (practice) setDraft({ text: SAMPLE_TEXT, reply: '', steps: true, practice: true });
  else if (!state.draft) setDraft({ text: '', reply: '', steps: true, practice: false });
  const d = state.draft;
  const sections = () => allSections(state.customSections);

  sheet((close) => {
    const text = h('textarea', { value: d.text, rows: 5, placeholder: 'Paste the recipe here. Leave blank if you will use a photo or link.', oninput: () => setDraft({ text: text.value }) });
    const steps = h('input', { type: 'checkbox', checked: d.steps, onchange: () => setDraft({ steps: steps.checked }) });
    const reply = h('textarea', { value: d.reply, rows: 5, placeholder: 'Paste Claude\'s reply here', oninput: () => setDraft({ reply: reply.value }) });
    const copied = h('p', { class: 'soft', role: 'status' });
    const manual = h('textarea', { readOnly: true, hidden: true, 'aria-label': 'Request to copy' });
    const error = h('p', { class: 'error', role: 'alert' });
    const copy = async () => {
      const request = buildRequest({ text: text.value, steps: steps.checked, sections: sections() });
      const ok = await copyText(request);
      copied.textContent = ok ? 'Copied. Open the Claude app, paste it into a new chat and send. Add your photo or link to that message if you have one.'
        : 'Your phone blocked copying. Select all the text below and copy it.';
      manual.hidden = ok;
      if (!ok) { manual.value = request; manual.select(); }
    };
    const read = () => {
      const result = readReply(reply.value, sections());
      error.textContent = result.error || '';
      if (result.error) return;
      // Your saved choice wins, then the app's own list, then what Claude suggested.
      for (const i of result.recipe.ingredients) {
        i.section = savedSection(i.name, state.mySections) || builtInSection(i.name, prices)
          || (i.section === OTHER ? autoSection(i.name) : i.section);
      }
      close();
      recipeForm(null, { imported: result.recipe, notes: result.notes, practice: d.practice });
    };
    return [
      sheetHead(d.practice ? 'Practice import' : 'Import with Claude', () => { close(); commit({ draft: null }); }, 'Cancel'),
      h('h3', {}, '1. Add your recipe'),
      field('Recipe text', text),
      h('label', { class: 'check' }, steps, h('span', {}, 'Include cooking steps')),
      h('h3', {}, '2. Send it to Claude'),
      button('Copy request', copy, 'main'), copied, manual,
      h('p', {}, h('a', { href: 'https://claude.ai/new', target: '_blank', rel: 'noopener noreferrer' }, 'Open Claude')),
      h('h3', {}, '3. Paste the reply'),
      d.practice && button('Use a sample reply', () => { reply.value = SAMPLE_REPLY; setDraft({ reply: SAMPLE_REPLY }); error.textContent = ''; }),
      field('Claude\'s reply', reply), error,
      button('Fill in the form', read, 'main'),
    ];
  }, { full: true });
}

// ---------- Tutorial ----------

function tutorial() {
  const fake = (label, cls = '') => h('div', { class: 'fake ' + cls }, label);
  const pages = [
    ['Welcome', 'Keep your grocery list here, save recipes, and add a recipe\'s ingredients for any number of serves. This short guide shows how to import a recipe for free using the Claude app.',
      [fake('Beef mince   500 g for 4 serves'), fake('Beef mince   125 g for 1 serve')]],
    ['1. Add your recipe', 'In Recipes, tap Import with Claude and paste the recipe text. If you have a photo or link instead, leave the text blank.',
      [fake('Import with Claude', 'main'), fake('Quick pickled vegetables (serves 4)…')]],
    ['2. Send it to Claude', 'Tap Copy request. Open the Claude app, paste into a new chat, add your photo or link if you have one, and send.',
      [fake('Copy request', 'main'), fake('Claude app: paste and send')]],
    ['3. Paste the reply', 'Copy Claude\'s reply, come back here and paste it. The form fills in for you to check. Nothing is saved until you tap Save recipe.',
      [fake('{ "name": "Quick pickled…",\n  "serves": 4, … }', 'code'), fake('Fill in the form', 'main')]],
  ];
  let page = 0;
  let next = null;
  const finish = () => { if (!state.tutorialDone) saveQuietly({ tutorialDone: true }); };
  sheet((close) => {
    const body = h('div', { class: 'step', 'aria-live': 'polite' });
    const draw = () => {
      const [title, words, picture] = pages[page];
      const last = page === pages.length - 1;
      body.replaceChildren(h('h2', {}, title), h('div', { class: 'picture', 'aria-hidden': 'true' }, picture), h('p', {}, words),
        h('div', { class: 'dots', 'aria-hidden': 'true' }, pages.map((_, i) => h('i', { class: i === page ? 'on' : '' }))),
        h('div', { class: 'row' }, page > 0 && button('Back', () => { page -= 1; draw(); }),
          last ? button('Practise with a sample', () => { next = () => openImport(true); close(); }, 'main') : button('Next', () => { page += 1; draw(); }, 'main')),
        ...(last ? [button('Finish without practising', close, 'plain')] : []));
    };
    draw();
    return [h('div', { class: 'head' }, h('span', { class: 'soft' }, 'How it works'), button('Skip', close, 'plain')), body];
  }, { full: true, onclose: () => { finish(); next?.(); } });
}

// ---------- Settings ----------

function settingsView() {
  const removeSection = (name) => {
    const move = (i) => (i.section === name ? { ...i, section: OTHER } : i);
    commit({
      customSections: state.customSections.filter((s) => s !== name),
      items: state.items.map(move),
      recipes: state.recipes.map((r) => ({ ...r, ingredients: r.ingredients.map(move) })),
      mySections: Object.fromEntries(Object.entries(state.mySections).filter(([, s]) => s !== name)),
    }, `${name} removed. Its items moved to Other.`, true);
  };
  const forget = (key) => {
    const rest = { ...state.mySections };
    delete rest[key];
    commit({ mySections: rest }, 'Saved section removed', true);
  };
  const saved = Object.entries(state.mySections).map(([key, s]) => [key, s, state.history.find((n) => nameKey(n) === key) || key])
    .sort((a, b) => a[2].localeCompare(b[2]));
  const mine = Object.keys(state.myPrices).length;
  return [
    h('div', { class: 'head' }, h('h1', {}, 'Settings')),
    h('h3', {}, 'Your sections'),
    state.customSections.length
      ? h('ul', { class: 'plainlist' }, state.customSections.map((s) => h('li', {}, h('span', {}, s), button('Remove', () => removeSection(s), 'plain danger', { 'aria-label': `Remove ${s}` }))))
      : h('p', { class: 'soft' }, 'You haven\'t added any. The built-in sections are always available.'),
    button('Add section', () => askSection(() => render())),
    h('h3', {}, 'Items you moved'),
    saved.length
      ? h('ul', { class: 'plainlist' }, saved.map(([key, s, label]) => h('li', {}, h('span', {}, label, h('small', { class: 'soft' }, ` always in ${s}`)),
        button('Reset', () => forget(key), 'plain danger', { 'aria-label': `Reset section for ${label}` }))))
      : h('p', { class: 'soft' }, 'Items are put in a section for you. To change one, tap the item in your list and choose another section.'),
    h('h3', {}, 'Prices'),
    h('p', { class: 'soft' }, `${pricesUpdated ? `Built-in prices are from ${niceDate(pricesUpdated)}.` : 'Built-in prices are not available yet.'} They are rough estimates of Australian supermarket prices, not live ones. You have set ${mine} of your own. Tap a price in your list to change it.`),
    h('h3', {}, 'Help'),
    button('Show the import guide', tutorial),
    h('h3', {}, 'Your data'),
    h('p', { class: 'soft' }, 'Your list, recipes and photos are stored only on this phone. Removing the app from your Home Screen can delete them, and there is no backup.'),
  ];
}

// ---------- Start ----------

const VIEWS = { List: listView, Recipes: recipesView, Settings: settingsView };

function render() {
  $('view').replaceChildren(...VIEWS[tab]().flat().filter(Boolean));
  $('tabs').replaceChildren(...Object.keys(VIEWS).map((t) => button(t, () => {
    tab = t;
    justAdded = null;
    hideToast();
    render();
    scrollTo(0, 0);
  }, '', { 'aria-current': t === tab ? 'page' : null })));
}

let pricesChecked = 0;
async function loadPrices() {
  if (Date.now() - pricesChecked < 3600e3) return;
  try {
    const data = await (await fetch('prices.json')).json();
    if (priceFileProblems(data).length) return; // keep the prices we have
    pricesChecked = Date.now();
    if (data.updated === pricesUpdated) return;
    prices = indexPrices(data);
    pricesUpdated = data.updated;
    // Don't redraw while someone is typing a new item.
    if (tab === 'List' && [...document.querySelectorAll('.add input')].some((i) => i.value)) return;
    render();
  } catch { /* offline with no saved copy: the list still works */ }
}

render();
if (loaded.damaged) notice('Your saved list could not be read, so the app has started empty.');
loadPrices();
document.addEventListener('visibilitychange', () => { if (!document.hidden) loadPrices(); });
if (state.draft) openImport();
else if (!state.tutorialDone) tutorial();
dropUnusedPhotos(state.recipes).catch(() => {});
navigator.storage?.persist?.().catch(() => {});
navigator.serviceWorker?.register('sw.js').catch(() => {});
