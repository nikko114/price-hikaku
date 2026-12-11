// 記録を CSV にする（Numbers・Excel で開ける）
// DOM に触らない純粋関数（tests/csv.test.js でテスト）
import { priceWithTax, unitPrice, compareUnitText, unitTypeOf } from './units.js';

export const CSV_HEADER = [
  '日付', '商品', 'カテゴリ', 'お店', 'チェーン', '値段', '入力', '税率(%)', '税込価格', '内容量', '単位', '入数',
  '単価(税込)', '比べる単位', '特売', '買った', '買った数', 'メモ', 'JAN', '写真',
];

export function csvFileName(dateStr) {
  return `price-hikaku-records-${dateStr}.csv`;
}

const round = (v, d) => (Number.isFinite(v) ? Math.round(v * 10 ** d) / 10 ** d : '');

// 1つのセル。文字は数式として動かないように（=, +, -, @ で始まるものは ' を付ける）
function cell(v, { text = false } = {}) {
  if (v == null || v === '') return '';
  let s = String(v);
  if (text && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) || (text && /^\s|\s$/.test(s)) ? `"${s.replace(/"/g, '""')}"` : s;
}

/**
 * 記録の CSV（新しい順）。Excel で文字化けしないように先頭に BOM、改行は CRLF
 * @param {{products:any[], stores:any[], records:any[]}} data
 */
export function buildRecordsCsv({ products, stores, records }) {
  const pmap = new Map(products.map((p) => [p.id, p]));
  const smap = new Map(stores.map((s) => [s.id, s]));
  const sorted = [...records].sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.createdAt || '').localeCompare(a.createdAt || ''));
  const lines = [CSV_HEADER.map((h) => cell(h)).join(',')];
  for (const r of sorted) {
    const p = pmap.get(r.productId);
    const s = smap.get(r.storeId);
    if (!p) continue;
    const ok = unitTypeOf(r.unit) === p.unitType;
    const u = ok ? unitPrice(r, p.compareAmount) : NaN;
    const withTax = priceWithTax(r);
    const t = (v) => cell(v, { text: true });
    lines.push([
      cell(r.date),
      t(p.name),
      t(p.category || ''),
      t(s?.name || ''),
      t(s?.chain || ''),
      cell(r.price),
      t(r.taxIncluded ? '税込' : '税抜'),
      cell(r.taxRate ?? p.taxRate ?? ''),
      cell(round(withTax, 2)),
      cell(r.amount),
      t(r.unit),
      cell(r.packCount || 1),
      cell(round(u, 2)),
      t(compareUnitText(p.unitType, p.compareAmount, p.countLabel)),
      t(r.isSale ? '特売' : ''),
      t(r.bought ? '買った' : ''),
      cell(r.bought ? r.boughtCount || 1 : ''),
      t(r.note || ''),
      cell(r.jan || ''),
      t(r.photoId ? 'あり' : ''),
    ].join(','));
  }
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}
