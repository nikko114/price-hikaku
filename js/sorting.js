// 商品の並び替え（商品・買い物リスト・家の在庫で共通。DOM に触らない純粋関数）

export const PRODUCT_SORTS = [
  ['recent', '最近の記録順'],
  ['name', '名前順'],
  ['created', '登録が新しい順'],
];

export function normalizeSort(value) {
  return PRODUCT_SORTS.some(([v]) => v === value) ? value : 'recent';
}

const byName = (a, b) => (a.name || '').localeCompare(b.name || '', 'ja');
const byCreatedDesc = (a, b) => (b.createdAt || '').localeCompare(a.createdAt || '');

/**
 * 商品どうしを比べる関数を返す（Array.prototype.sort に渡す）
 * @param {string} sort 'recent' | 'name' | 'created'
 * @param {(product:object)=>object|null} latestOf その商品のいちばん新しい記録（なければ null）
 */
export function productComparator(sort, latestOf = () => null) {
  const s = normalizeSort(sort);
  if (s === 'name') return (a, b) => byName(a, b) || byCreatedDesc(a, b);
  if (s === 'created') return (a, b) => byCreatedDesc(a, b) || byName(a, b);
  // 最近の記録順（記録のない商品は後ろで、登録が新しい順）
  return (a, b) => {
    const la = latestOf(a);
    const lb = latestOf(b);
    if (la && lb) {
      if (la.date !== lb.date) return (lb.date || '').localeCompare(la.date || '');
      return (lb.createdAt || '').localeCompare(la.createdAt || '') || byName(a, b);
    }
    if (la) return -1;
    if (lb) return 1;
    return byCreatedDesc(a, b) || byName(a, b);
  };
}
