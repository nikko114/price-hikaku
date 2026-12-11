// アプリのデータ（メモリ上）と保存・変更通知
import * as db from './db.js';
import { DEFAULT_SETTINGS, DEFAULT_META } from './defaults.js';
import { normalizeProduct, normalizeBarcodeEntries, barcodeCodes, barcodeEntries, hasSize } from './sizes.js';

const KEYS = ['products', 'stores', 'records', 'list', 'settings', 'meta'];

let data = {
  products: [],
  stores: [],
  records: [],
  list: [], // 買い物リスト

  settings: { ...DEFAULT_SETTINGS },
  meta: { ...DEFAULT_META },
};

const listeners = new Set();

export function init() {
  const raw = db.loadAll();
  data = {
    // バーコードは v0.7.0 の文字列の形から { code, amount, unit, packCount, label } に直す
    products: Array.isArray(raw.products) ? raw.products.map(normalizeProduct) : [],
    stores: Array.isArray(raw.stores) ? raw.stores : [],
    records: Array.isArray(raw.records) ? raw.records : [],
    list: Array.isArray(raw.list) ? raw.list : [],
    settings: { ...DEFAULT_SETTINGS, ...(raw.settings || {}) },
    meta: { ...DEFAULT_META, ...(raw.meta || {}) },
  };
}

// ---- 読み取り ----
export const products = () => data.products;
export const stores = () => data.stores;
export const records = () => data.records;
export const settings = () => data.settings;
export const meta = () => data.meta;
export const product = (id) => data.products.find((p) => p.id === id) || null;
export const store = (id) => data.stores.find((s) => s.id === id) || null;
export const record = (id) => data.records.find((r) => r.id === id) || null;
export const recordsOfProduct = (id) => data.records.filter((r) => r.productId === id);
export const recordsOfStore = (id) => data.records.filter((r) => r.storeId === id);
export const listItems = () => data.list;
export const listItemOfProduct = (productId) => data.list.find((x) => x.productId === productId && !x.checked) || null;
// バーコード（JAN）から商品
export const productByBarcode = (code) => (code ? data.products.find((p) => barcodeCodes(p).includes(code)) || null : null);
// そのバーコードで記録したいちばん新しい記録（内容量・入数を入れるため）
export function latestRecordWithJan(code) {
  let best = null;
  for (const r of data.records) {
    if (r.jan !== code) continue;
    if (!best || r.date > best.date || (r.date === best.date && (r.createdAt || '') > (best.createdAt || ''))) best = r;
  }
  return best;
}

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function emit(changed) {
  for (const fn of listeners) {
    try {
      fn(changed);
    } catch (err) {
      console.error(err);
    }
  }
}

// 短いID（時刻 + ランダム）
export function uid() {
  const rand = Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => (b % 36).toString(36)).join('');
  return Date.now().toString(36) + rand;
}

function stamp(obj, isNew) {
  const now = new Date().toISOString();
  return isNew ? { ...obj, createdAt: now, updatedAt: now } : { ...obj, updatedAt: now };
}

/**
 * まとめて変更して保存する。fn の中で draft.xxx に新しい配列/オブジェクトを代入する。
 * 保存に失敗したら（容量オーバーなど）元に戻して例外を投げる。
 */
export function batch(fn) {
  const draft = { ...data };
  const result = fn(draft);
  const changed = KEYS.filter((k) => draft[k] !== data[k]);
  if (!changed.length) return result;
  const saved = [];
  try {
    for (const k of changed) {
      db.save(k, draft[k]);
      saved.push(k);
    }
  } catch (err) {
    for (const k of saved) {
      try {
        db.save(k, data[k]);
      } catch {
        /* 元に戻せなくても続ける */
      }
    }
    throw err;
  }
  for (const k of changed) data[k] = draft[k];
  emit(changed);
  return result;
}

// ---- 商品 ----
// fields.barcodes は [{ code, amount, unit, packCount, label }]（文字列の配列でもよい）。
// ほかの商品に付いていたバーコードは、そちらから外す
export function createProduct(fields) {
  return batch((d) => {
    const p = normalizeProduct(stamp({ id: uid(), ...fields }, true));
    releaseBarcodes(d, p.id, barcodeCodes(p));
    d.products = [...d.products, p];
    return p;
  });
}

export function updateProduct(id, fields) {
  return batch((d) => {
    let updated = null;
    d.products = d.products.map((p) => (p.id === id ? (updated = normalizeProduct(stamp({ ...p, ...fields }, false))) : p));
    if (updated && fields.barcodes !== undefined) releaseBarcodes(d, id, barcodeCodes(updated));
    return updated;
  });
}

// 商品と、その記録を削除。元に戻す関数を返す（写真は起動時の掃除で消える）
export function deleteProduct(id) {
  const removed = { product: product(id), records: recordsOfProduct(id), list: data.list.filter((x) => x.productId === id) };
  batch((d) => {
    d.products = d.products.filter((p) => p.id !== id);
    d.records = d.records.filter((r) => r.productId !== id);
    if (removed.list.length) d.list = d.list.filter((x) => x.productId !== id);
  });
  return () =>
    batch((d) => {
      if (removed.product && !d.products.some((p) => p.id === id)) d.products = [...d.products, removed.product];
      const ids = new Set(d.records.map((r) => r.id));
      d.records = [...d.records, ...removed.records.filter((r) => !ids.has(r.id))];
      const listIds = new Set(d.list.map((x) => x.id));
      if (removed.list.length) d.list = [...d.list, ...removed.list.filter((x) => !listIds.has(x.id))];
    });
}

// ---- お店 ----
export function createStore(fields) {
  return batch((d) => {
    const s = stamp({ id: uid(), ...fields }, true);
    d.stores = [...d.stores, s];
    return s;
  });
}

export function updateStore(id, fields) {
  return batch((d) => {
    let updated = null;
    d.stores = d.stores.map((s) => (s.id === id ? (updated = stamp({ ...s, ...fields }, false)) : s));
    return updated;
  });
}

export function deleteStore(id) {
  const removed = { store: store(id), records: recordsOfStore(id) };
  batch((d) => {
    d.stores = d.stores.filter((s) => s.id !== id);
    d.records = d.records.filter((r) => r.storeId !== id);
  });
  return () =>
    batch((d) => {
      if (removed.store && !d.stores.some((s) => s.id === id)) d.stores = [...d.stores, removed.store];
      const ids = new Set(d.records.map((r) => r.id));
      d.records = [...d.records, ...removed.records.filter((r) => !ids.has(r.id))];
    });
}

// 同じお店が2つあるとき: from の記録をすべて to に移して from を消す。
// to に足りない情報（チェーン名・位置・OSM の ID）は from から補い、メモはつなげる。元に戻す関数を返す
export function mergeStores(fromId, toId) {
  const from = store(fromId);
  const to = store(toId);
  if (!from || !to || fromId === toId) return () => {};
  const moved = new Set(data.records.filter((r) => r.storeId === fromId).map((r) => r.id));
  const hasLoc = (s) => Number.isFinite(s.lat) && Number.isFinite(s.lng);
  batch((d) => {
    d.records = d.records.map((r) => (moved.has(r.id) ? stamp({ ...r, storeId: toId }, false) : r));
    d.stores = d.stores
      .filter((s) => s.id !== fromId)
      .map((s) =>
        s.id === toId
          ? stamp(
              {
                ...s,
                chain: s.chain || from.chain || '',
                lat: hasLoc(s) ? s.lat : hasLoc(from) ? from.lat : null,
                lng: hasLoc(s) ? s.lng : hasLoc(from) ? from.lng : null,
                osmId: s.osmId || from.osmId || null,
                memo: [...new Set([s.memo, from.memo].filter(Boolean))].join(' / '),
              },
              false,
            )
          : s,
      );
  });
  return () =>
    batch((d) => {
      d.records = d.records.map((r) => (moved.has(r.id) ? stamp({ ...r, storeId: fromId }, false) : r));
      d.stores = [...d.stores.filter((s) => s.id !== toId && s.id !== fromId), to, from];
    });
}

// ---- 記録 ----
// バーコードを商品に付ける（1つのバーコードは1つの商品だけ。ほかの商品に付いていたら外す）
// size（記録の内容量）があれば、そのバーコードのサイズとして覚える
//   update = false のときは、まだサイズを覚えていないときだけ入れる（古い記録の直しなど）
function attachBarcode(d, productId, code, size = null, { update = true } = {}) {
  if (!code || !productId) return;
  const owner = d.products.find((p) => p.id !== productId && barcodeCodes(p).includes(code));
  const fromOwner = owner ? barcodeEntries(owner).find((e) => e.code === code) : null;
  releaseBarcodes(d, productId, [code]);
  d.products = d.products.map((p) => {
    if (p.id !== productId) return p;
    const list = barcodeEntries(p);
    const i = list.findIndex((e) => e.code === code);
    const sized = size && normalizeBarcodeEntries([{ code, ...size }], p.unitType)[0];
    const newSize = sized && hasSize(sized) ? { amount: sized.amount, unit: sized.unit, packCount: sized.packCount } : null;
    if (i < 0) {
      // 別の商品から移すときは、名前（詰め替えなど）も引き継ぐ
      const entry = normalizeBarcodeEntries([{ ...(fromOwner || {}), code, ...(newSize || {}) }], p.unitType)[0];
      return stamp({ ...p, barcodes: [...list, entry] }, false);
    }
    const old = list[i];
    if (!newSize || (hasSize(old) && !update)) return p;
    if (old.amount === newSize.amount && old.unit === newSize.unit && old.packCount === newSize.packCount) return p;
    const next = [...list];
    next[i] = { ...old, ...newSize };
    return stamp({ ...p, barcodes: next }, false);
  });
}

// ほかの商品から、そのバーコードを外す
function releaseBarcodes(d, keepId, codes) {
  if (!Array.isArray(codes) || !codes.length) return;
  d.products = d.products.map((p) =>
    p.id !== keepId && barcodeCodes(p).some((c) => codes.includes(c))
      ? stamp({ ...p, barcodes: barcodeEntries(p).filter((e) => !codes.includes(e.code)) }, false)
      : p,
  );
}

/**
 * 記録を保存する。必要なら新しい商品・お店も一緒に作る（すべて成功するか、何も変えないか）
 * record.jan があれば、そのバーコードを商品にも付けて、記録の内容量をそのバーコードのサイズとして覚える
 * @param {{recordId?:string, record:object, newProduct?:object, newStore?:object, storePatch?:object}} p
 */
export function saveRecord({ recordId = null, record: fields, newProduct = null, newStore = null, storePatch = null }) {
  return batch((d) => {
    let { productId, storeId } = fields;
    if (newProduct) {
      const p = normalizeProduct(stamp({ id: uid(), ...newProduct }, true));
      d.products = [...d.products, p];
      productId = p.id;
    }
    const size = { amount: fields.amount, unit: fields.unit, packCount: fields.packCount };
    attachBarcode(d, productId, fields.jan, size, { update: !recordId });
    if (newStore) {
      const s = stamp({ id: uid(), ...newStore }, true);
      d.stores = [...d.stores, s];
      storeId = s.id;
    }
    if (storePatch && storeId) {
      d.stores = d.stores.map((s) => {
        if (s.id !== storeId) return s;
        const changed = Object.keys(storePatch).some((k) => s[k] !== storePatch[k]);
        return changed ? stamp({ ...s, ...storePatch }, false) : s;
      });
    }
    let saved = null;
    if (recordId) {
      d.records = d.records.map((r) => (r.id === recordId ? (saved = stamp({ ...r, ...fields, productId, storeId }, false)) : r));
    } else {
      saved = stamp({ id: uid(), ...fields, productId, storeId }, true);
      d.records = [...d.records, saved];
    }
    return saved;
  });
}

export function deleteRecord(id) {
  const removed = record(id);
  batch((d) => {
    d.records = d.records.filter((r) => r.id !== id);
  });
  return () =>
    batch((d) => {
      if (removed && !d.records.some((r) => r.id === id)) d.records = [...d.records, removed];
    });
}

// ---- 家の在庫 ----
// 0 より小さくはしない（小数は1桁に丸める）
export function setStock(productId, value) {
  const v = Math.max(0, Math.round(Number(value) * 10) / 10);
  if (!Number.isFinite(v)) return null;
  return batch((d) => {
    d.products = d.products.map((p) => (p.id === productId ? stamp({ ...p, stock: v, stockUpdatedAt: new Date().toISOString() }, false) : p));
  });
}

export function adjustStock(productId, delta) {
  const p = product(productId);
  if (!p) return null;
  return setStock(productId, (Number.isFinite(p.stock) ? p.stock : 0) + Number(delta));
}

// 在庫の一覧に出さない（hidden = true）／出す。数はそのまま残す
export function setStockHidden(productId, hidden) {
  return batch((d) => {
    d.products = d.products.map((p) => (p.id === productId ? stamp({ ...p, stockHidden: !!hidden }, false) : p));
  });
}

export function setStockMin(productId, min) {
  return batch((d) => {
    d.products = d.products.map((p) =>
      p.id === productId ? stamp({ ...p, stockMin: min == null || min === '' ? null : Math.max(0, Number(min)) }, false) : p,
    );
  });
}

// ---- 買い物リスト ----
// 項目: { id, productId|null, name, qty（買う数）, checked, checkedAt }
export const MAX_LIST_QTY = 99;
const clampQty = (n) => Math.min(MAX_LIST_QTY, Math.max(1, Math.round(Number(n)) || 1));

// 商品（productId）か、まだ登録していないもののメモ（name）を入れる。同じ商品は1つだけ
// （買ったものをもう一度入れると、チェックを外して数を入れ直す）
export function addToList({ productId = null, name = '', qty = 1 }) {
  return batch((d) => {
    if (productId) {
      const existing = d.list.find((x) => x.productId === productId);
      if (existing) {
        if (!existing.checked) return existing;
        let updated = existing;
        d.list = d.list.map((x) => (x === existing ? (updated = stamp({ ...x, checked: false, checkedAt: null, qty: clampQty(qty) }, false)) : x));
        return updated;
      }
    }
    const item = stamp({ id: uid(), productId, name: productId ? '' : name.trim(), qty: clampQty(qty), checked: false, checkedAt: null }, true);
    d.list = [...d.list, item];
    return item;
  });
}

// 買う数を変える（1〜99。0 にしたいときは removeListItem を使う）
export function setListQty(id, qty) {
  const q = clampQty(qty);
  const item = data.list.find((x) => x.id === id);
  if (!item || item.qty === q) return item || null;
  return batch((d) => {
    let updated = null;
    d.list = d.list.map((x) => (x.id === id ? (updated = stamp({ ...x, qty: q }, false)) : x));
    return updated;
  });
}


export function toggleListItem(id) {
  return batch((d) => {
    d.list = d.list.map((x) => (x.id === id ? stamp({ ...x, checked: !x.checked, checkedAt: x.checked ? null : new Date().toISOString() }, false) : x));
  });
}

// 消して、元に戻す関数を返す
function removeListWhere(pred) {
  const removed = data.list.filter(pred);
  if (!removed.length) return () => {};
  batch((d) => {
    d.list = d.list.filter((x) => !pred(x));
  });
  return () =>
    batch((d) => {
      const ids = new Set(d.list.map((x) => x.id));
      d.list = [...d.list, ...removed.filter((x) => !ids.has(x.id))];
    });
}

export const removeListItem = (id) => removeListWhere((x) => x.id === id);
export const clearCheckedList = () => removeListWhere((x) => x.checked);

export function uncheckAllList() {
  return batch((d) => {
    d.list = d.list.map((x) => (x.checked ? stamp({ ...x, checked: false, checkedAt: null }, false) : x));
  });
}

// ---- カテゴリ ----
// oldName が null なら追加。名前を変えたら、そのカテゴリの商品も新しい名前に
// （税率は新しく商品を作るときの最初の値。作ってある商品の税率は変えない）
export function saveCategory(oldName, { name, taxRate, emoji }) {
  const newName = String(name || '').trim();
  if (!newName) throw new Error('カテゴリ名を入れてください');
  const list = data.settings.categories || [];
  if (list.some((c) => c.name === newName && c.name !== oldName)) throw new Error(`「${newName}」はもうあります`);
  const entry = { name: newName, taxRate: Number(taxRate) === 10 ? 10 : 8, emoji: String(emoji || '').trim() || '📦' };
  return batch((d) => {
    const cats = d.settings.categories || [];
    const i = oldName == null ? -1 : cats.findIndex((c) => c.name === oldName);
    const next = [...cats];
    if (i >= 0) next[i] = entry;
    else next.push(entry);
    d.settings = { ...d.settings, categories: next };
    if (oldName != null && oldName !== newName) {
      d.products = d.products.map((p) => (p.category === oldName ? stamp({ ...p, category: newName }, false) : p));
    }
    return entry;
  });
}

// カテゴリを消す。そのカテゴリの商品は「カテゴリなし」に。元に戻す関数を返す
export function deleteCategory(name) {
  const cats = data.settings.categories || [];
  const index = cats.findIndex((c) => c.name === name);
  const removed = index >= 0 ? cats[index] : null;
  const affected = new Set(data.products.filter((p) => p.category === name).map((p) => p.id));
  batch((d) => {
    d.settings = { ...d.settings, categories: (d.settings.categories || []).filter((c) => c.name !== name) };
    if (affected.size) d.products = d.products.map((p) => (affected.has(p.id) ? stamp({ ...p, category: '' }, false) : p));
  });
  return () =>
    batch((d) => {
      if (removed && !(d.settings.categories || []).some((c) => c.name === name)) {
        const next = [...(d.settings.categories || [])];
        next.splice(Math.min(index, next.length), 0, removed);
        d.settings = { ...d.settings, categories: next };
      }
      if (affected.size) d.products = d.products.map((p) => (affected.has(p.id) && !p.category ? stamp({ ...p, category: name }, false) : p));
    });
}

// ---- 設定など ----
export function updateSettings(patch) {
  return batch((d) => {
    d.settings = { ...d.settings, ...patch };
  });
}

export function updateMeta(patch) {
  return batch((d) => {
    d.meta = { ...d.meta, ...patch };
  });
}

// バックアップから戻すとき（settings を渡さなければ今の設定のまま）
export function replaceData({ products: ps, stores: ss, records: rs, list: ls, settings: st }) {
  return batch((d) => {
    d.products = ps.map(normalizeProduct);
    d.stores = ss;
    d.records = rs;
    if (Array.isArray(ls)) d.list = ls;
    if (st) d.settings = { ...DEFAULT_SETTINGS, ...st };
  });
}

export function clearAll() {
  return batch((d) => {
    d.products = [];
    d.stores = [];
    d.records = [];
    d.list = [];
    d.settings = { ...DEFAULT_SETTINGS };
    d.meta = { ...DEFAULT_META, installHintDismissed: d.meta.installHintDismissed, persistRequested: d.meta.persistRequested };
  });
}

// 使っている写真（商品の写真・記録の値札/レシートの写真）
export function usedImageIds({ products = [], records = [] }) {
  return new Set([...products.map((p) => p.imageId), ...records.map((r) => r.photoId)].filter(Boolean));
}

export function referencedImageIds() {
  return usedImageIds(data);
}
