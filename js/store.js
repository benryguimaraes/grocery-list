// Saving and loading. Everything stays on this device.
import { UNITS, OTHER, newId, priceProblem, remember } from './logic.js';

const KEY = 'grocery-list:data';

export const emptyState = () => ({
  items: [], recipes: [], customSections: [], myPrices: {},
  mySections: {}, history: [], tutorialDone: false, draft: null,
});

const text = (v) => (typeof v === 'string' ? v : '');
const list = (v) => (Array.isArray(v) ? v : []);
const qty = (v) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null);

const line = (i) => ({
  name: text(i.name).trim(), qty: qty(i.qty),
  unit: UNITS.includes(i.unit) ? i.unit : '', section: text(i.section) || OTHER,
});

/** Keeps whatever is usable from saved data. */
export function tidy(raw) {
  const s = emptyState();
  if (!raw || typeof raw !== 'object') return s;
  s.items = list(raw.items).filter((i) => i && text(i.name).trim())
    .map((i) => ({ id: text(i.id) || newId(), ...line(i), checked: i.checked === true }));
  s.recipes = list(raw.recipes).filter((r) => r && text(r.name).trim() && qty(r.serves)).map((r) => ({
    id: text(r.id) || newId(), name: text(r.name).trim(), serves: r.serves,
    ingredients: list(r.ingredients).filter((i) => i && text(i.name).trim()).map(line),
    uses: list(r.uses).filter((u) => u && text(u.id) && qty(u.serves)).map((u) => ({ id: u.id, serves: u.serves })),
    ratio: text(r.ratio), steps: text(r.steps), link: text(r.link), photoId: text(r.photoId),
  }));
  // Links to recipes that no longer exist are dropped, and so are repeats.
  for (const r of s.recipes) {
    r.uses = r.uses.filter((u, i, all) => s.recipes.some((x) => x.id === u.id) && all.findIndex((x) => x.id === u.id) === i);
  }
  s.customSections = [...new Set(list(raw.customSections).filter((c) => text(c).trim()))];
  for (const [k, p] of Object.entries(raw.myPrices || {})) if (!priceProblem(p)) s.myPrices[k] = p;
  for (const [k, v] of Object.entries(raw.mySections || {})) if (text(v)) s.mySections[k] = v;
  // Before there was a history, start it from what is already saved.
  s.history = Array.isArray(raw.history) ? raw.history.filter((n) => text(n).trim())
    : remember([], [...s.items, ...s.recipes.flatMap((r) => r.ingredients)].map((i) => i.name));
  s.tutorialDone = raw.tutorialDone === true;
  if (raw.draft && typeof raw.draft === 'object') {
    s.draft = {
      text: text(raw.draft.text), reply: text(raw.draft.reply),
      steps: raw.draft.steps !== false, practice: raw.draft.practice === true,
    };
  }
  return s;
}

/** Returns { state, damaged }. Unreadable data is set aside rather than overwritten. */
export function load() {
  let raw = null;
  try {
    raw = localStorage.getItem(KEY);
    return { state: tidy(raw ? JSON.parse(raw) : null), damaged: false };
  } catch {
    try { if (raw) localStorage.setItem(KEY + ':damaged', raw); } catch { /* nothing more we can do */ }
    return { state: emptyState(), damaged: true };
  }
}

export function save(state) {
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
}

// ---------- Photos (IndexedDB, because they are too big for localStorage) ----------

function withPhotos(mode, action) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('grocery-list', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('photos');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction('photos', mode);
      const req = action(tx.objectStore('photos'));
      tx.oncomplete = () => { db.close(); resolve(req.result); };
      tx.onerror = tx.onabort = () => { db.close(); reject(tx.error); };
    };
  });
}

export const getPhoto = (id) => withPhotos('readonly', (s) => s.get(id));

/** Stores a picture and returns its id. */
export async function savePhoto(blob) {
  const id = newId();
  await withPhotos('readwrite', (s) => s.put(blob, id));
  return id;
}

export async function shrinkPhoto(file, max = 1400) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const scale = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((r) => canvas.toBlob(r, 'image/jpeg', 0.8));
    if (!blob) throw new Error('Could not convert photo');
    return blob;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Removes photos no recipe uses any more. Run at start-up, so Undo can still bring a photo back. */
export async function dropUnusedPhotos(recipes) {
  const used = new Set(recipes.map((r) => r.photoId));
  const ids = await withPhotos('readonly', (s) => s.getAllKeys());
  for (const id of ids) if (!used.has(id)) await withPhotos('readwrite', (s) => s.delete(id));
}
