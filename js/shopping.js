// 買い物リストを「どのお店で買うと最安か」で分ける（DOM に触らない純粋関数）

// 項目の買う数（昔の項目には qty がないので 1）
export function listQtyOf(item) {
  const n = Math.round(Number(item?.qty));
  return Number.isFinite(n) && n >= 1 ? n : 1;
}

const nameOf = (e) => e.summary?.product?.name || e.item.name || '';
const byName = (a, b) => nameOf(a).localeCompare(nameOf(b), 'ja');

/**
 * @param {object[]} items 買い物リストの項目 { id, productId|null, name, qty, checked, checkedAt, createdAt }
 * @param {(productId:string)=>object|null} summaryOf 商品ごとの集計（compare.summarize の結果）
 * @param {{hereStoreId?:string|null, compare?:(a:object,b:object)=>number}} opts
 *   hereStoreId: いまいるお店（わかれば、そのお店のまとまりを先頭に）
 *   compare: お店ごとのまとまりの中の並び順（項目どうしを比べる。省略すると名前順）
 * @returns {{groups:{storeId:string|null, items:object[]}[], done:object[], openCount:number}}
 *   groups の各 items: { item, summary, best, here }
 *     best: 最安のお店の集計（記録がなければ null）
 *     here: いまいるお店の集計（そのお店の記録があれば）
 */
export function groupShoppingList(items, summaryOf, { hereStoreId = null, compare = byName } = {}) {
  const byStore = new Map();
  const done = [];
  for (const item of items) {
    const summary = item.productId ? summaryOf(item.productId) : null;
    const best = summary?.best || null;
    const here = hereStoreId && summary ? summary.stores.find((s) => s.storeId === hereStoreId) || null : null;
    const entry = { item, summary, best, here };
    if (item.checked) {
      done.push(entry);
      continue;
    }
    const key = best ? best.storeId : '';
    if (!byStore.has(key)) byStore.set(key, []);
    byStore.get(key).push(entry);
  }
  const groups = [...byStore.entries()].map(([key, list]) => ({
    storeId: key || null,
    items: list.sort((a, b) => compare(a, b) || byName(a, b)),
  }));
  // いまいるお店 → 品数の多いお店 → 記録がないもの（最後）
  groups.sort((a, b) => {
    if (!a.storeId !== !b.storeId) return a.storeId ? -1 : 1;
    if (hereStoreId && (a.storeId === hereStoreId) !== (b.storeId === hereStoreId)) return a.storeId === hereStoreId ? -1 : 1;
    return b.items.length - a.items.length;
  });
  done.sort((a, b) => (b.item.checkedAt || '').localeCompare(a.item.checkedAt || ''));
  return { groups, done, openCount: items.filter((x) => !x.checked).length };
}
