// 節約メーター: 「買った」記録で、ほかのお店より安く買えた（浮いた）額を数える（DOM に触らない純粋関数）
//
// 比べる相手: 同じ商品の「ほかのお店の、買った日までの最新の通常価格（特売を除く）」の平均。
//             買った日より staleDays 日以上前の記録は使わない（古い値段と比べないように）。
// 浮いた額  : (相手の平均単価 − 買った単価) ÷ 比べる単位 × 買った量
//             高いお店で買ったときはマイナスになる（そのまま正直に出す）
import { unitPrice, totalBase, unitTypeOf } from './units.js';
import { daysBetween } from './format.js';
import { groupBy, byNewest } from './compare.js';

export const KATSUDON_YEN = 800; // README の本音より「好きな時にカツ丼」
export const CAN_COFFEE_YEN = 130; // 「缶コーヒー毎日買ってこい」

export function referencePrice(record, product, records, { staleDays = 90 } = {}) {
  const latest = new Map(); // storeId → 最新の記録
  for (const r of records) {
    if (r.productId !== product.id || r.storeId === record.storeId || r.isSale) continue;
    if (unitTypeOf(r.unit) !== product.unitType || r.date > record.date) continue;
    if (daysBetween(r.date, record.date) > staleDays) continue;
    const cur = latest.get(r.storeId);
    if (!cur || byNewest(r, cur) < 0) latest.set(r.storeId, r);
  }
  const prices = [...latest.values()].map((r) => unitPrice(r, product.compareAmount)).filter(Number.isFinite);
  if (!prices.length) return null;
  return { price: prices.reduce((a, b) => a + b, 0) / prices.length, stores: prices.length };
}

export function boughtCountOf(record) {
  const n = Number(record.boughtCount);
  return n > 0 ? n : 1;
}

export function savingsOf(record, product, records, opts) {
  const u = unitPrice(record, product.compareAmount);
  const reference = referencePrice(record, product, records, opts);
  if (!reference || !Number.isFinite(u)) return { saved: null, reference, unitPrice: u };
  const qty = totalBase(record) * boughtCountOf(record);
  return { saved: ((reference.price - u) / product.compareAmount) * qty, reference, unitPrice: u };
}

export function prevMonth(ym) {
  const [y, m] = ym.split('-').map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
}

/**
 * @returns {{items:object[], uncomparable:number, thisMonth:object, lastMonth:object, total:object, months:object[]}}
 *   items: 比べられた「買った」記録（新しい順） { record, product, saved, reference, unitPrice }
 *   uncomparable: 比べる相手がなかった「買った」記録の数
 *   thisMonth / lastMonth / total / months[]: { ym, saved, count }
 */
export function savingsSummary(records, productOf, { today, staleDays = 90 } = {}) {
  const byProduct = groupBy(records, (r) => r.productId);
  const items = [];
  let uncomparable = 0;
  for (const r of records) {
    if (!r.bought) continue;
    const p = productOf(r.productId);
    if (!p) continue;
    const s = savingsOf(r, p, byProduct.get(r.productId) || [], { staleDays });
    if (s.saved == null) uncomparable += 1;
    else items.push({ record: r, product: p, ...s });
  }
  items.sort((a, b) => byNewest(a.record, b.record));
  const months = new Map();
  for (const it of items) {
    const ym = it.record.date.slice(0, 7);
    const m = months.get(ym) || { ym, saved: 0, count: 0 };
    m.saved += it.saved;
    m.count += 1;
    months.set(ym, m);
  }
  const thisYm = String(today).slice(0, 7);
  const lastYm = prevMonth(thisYm);
  const empty = (ym) => ({ ym, saved: 0, count: 0 });
  return {
    items,
    uncomparable,
    thisMonth: months.get(thisYm) || empty(thisYm),
    lastMonth: months.get(lastYm) || empty(lastYm),
    total: { ym: null, saved: items.reduce((a, it) => a + it.saved, 0), count: items.length },
    months: [...months.values()].sort((a, b) => b.ym.localeCompare(a.ym)),
  };
}

// ¥1,240 → カツ丼 1.55杯・缶コーヒー 9.5本
export function treats(yen) {
  return { katsudon: yen / KATSUDON_YEN, coffee: yen / CAN_COFFEE_YEN };
}
