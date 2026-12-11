// 商品のバーコード（JAN）とサイズ（DOM に触らない純粋関数）
// 同じ商品でもサイズ違い（本体・詰め替え・大容量）は JAN が違う。
// product.barcodes = [{ code, amount, unit, packCount, label }]
//   amount / unit / packCount … そのバーコードの内容量（わからなければ null）
//   label … 「詰め替え」「本体」など（なければ ''）
// v0.7.0 までは文字列の配列だったので、読み込むときに直す
import { unitTypeOf, totalBase } from './units.js';
import { fmtAmount } from './format.js';

const JAN_RE = /^(\d{8}|\d{13})$/;
export const MAX_LABEL = 20;

function toEntry(item, unitType) {
  const obj = typeof item === 'string' ? { code: item } : item;
  if (!obj || typeof obj !== 'object' || typeof obj.code !== 'string' || !JAN_RE.test(obj.code)) return null;
  const amount = Number(obj.amount);
  const unit = typeof obj.unit === 'string' ? obj.unit : '';
  const type = unitTypeOf(unit);
  const hasSize = obj.amount != null && Number.isFinite(amount) && amount > 0 && !!type && (!unitType || type === unitType);
  const pack = Number(obj.packCount);
  return {
    code: obj.code,
    amount: hasSize ? amount : null,
    unit: hasSize ? unit : null,
    packCount: hasSize ? (Number.isInteger(pack) && pack >= 1 ? pack : 1) : null,
    label: typeof obj.label === 'string' ? obj.label.normalize('NFC').trim().slice(0, MAX_LABEL) : '',
  };
}

/**
 * バーコードの一覧を正しい形に（古い文字列の形も受け付ける。同じ JAN は1つだけ）
 * unitType を渡すと、商品の量の種類と合わない内容量は消す
 */
export function normalizeBarcodeEntries(list, unitType = null) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const out = [];
  for (const item of list) {
    const e = toEntry(item, unitType);
    if (!e || seen.has(e.code)) continue;
    seen.add(e.code);
    out.push(e);
  }
  return out;
}

// 商品を新しい形に（変える必要がなければ同じオブジェクトを返す）
export function normalizeProduct(p) {
  if (!p || p.barcodes === undefined) return p;
  const barcodes = normalizeBarcodeEntries(p.barcodes, p.unitType);
  const same =
    Array.isArray(p.barcodes) &&
    p.barcodes.length === barcodes.length &&
    p.barcodes.every((e, i) => e && typeof e === 'object' && ['code', 'amount', 'unit', 'packCount', 'label'].every((k) => e[k] === barcodes[i][k]));
  return same ? p : { ...p, barcodes };
}

export function barcodeEntries(product) {
  return Array.isArray(product?.barcodes) ? product.barcodes.filter((e) => e && typeof e.code === 'string') : [];
}

export function barcodeCodes(product) {
  return barcodeEntries(product).map((e) => e.code);
}

export function barcodeEntry(product, code) {
  return (code && barcodeEntries(product).find((e) => e.code === code)) || null;
}

export function hasSize(entry) {
  return !!entry && Number(entry.amount) > 0 && !!entry.unit;
}

// 内容量の表示。例: 「詰め替え 360ml」「400g」「詰め替え」（どちらもなければ ''）
export function sizeText(entry) {
  if (!entry) return '';
  const size = hasSize(entry) ? fmtAmount(entry) : '';
  return [entry.label || '', size].filter(Boolean).join(' ');
}

// 同じ内容量か（500ml と 0.5L も同じ）
export function sameSize(a, b) {
  const ta = totalBase(a);
  const tb = totalBase(b);
  return ta > 0 && tb > 0 && unitTypeOf(a.unit) === unitTypeOf(b.unit) && Math.abs(ta - tb) < 1e-6 * Math.max(ta, tb);
}

/**
 * 記録がどのサイズのものか（サイズ別に比べるため）
 * - バーコード付きの記録 … その JAN
 * - バーコードなしでも、内容量が登録済みのサイズと同じなら … その JAN
 * - それ以外 … ''（量り売りなど、バーコードで分けられないもの）
 */
export function recordSizeKey(record, product) {
  if (record.jan) return record.jan;
  for (const e of barcodeEntries(product)) if (hasSize(e) && sameSize(record, e)) return e.code;
  return '';
}
