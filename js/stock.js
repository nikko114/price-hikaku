// 家の在庫（DOM に触らない純粋関数）
// 在庫は商品ごとに product.stock（数。null/undefined なら記録していない）と
// product.stockMin（これ以下になったら「少ない」。null なら知らせない）で持つ
import { boughtCountOf } from './savings.js';

export function isTracked(product) {
  return Number.isFinite(product?.stock);
}

// 在庫の数え方: 個数で比べる商品はその数え方（個・ロール・枚…）、それ以外は「個」（パック・本・袋の数）
export function stockUnitOf(product) {
  return product?.unitType === 'count' ? product.countLabel || '個' : '個';
}

export function isLow(product) {
  return isTracked(product) && Number.isFinite(product.stockMin) && product.stock <= product.stockMin;
}

// 「買った」記録で増える在庫の数
//   個数で比べる商品: 内容量 × 入数 × 買った数（卵10個入りを1つ → +10個）
//   それ以外       : 入数 × 買った数（牛乳1L を2本 → +2、ヨーグルト70g×4個 を1つ → +4）
export function stockIncrementOf(record, product) {
  const pack = Number(record.packCount) > 0 ? Number(record.packCount) : 1;
  const count = boughtCountOf(record);
  if (product?.unitType === 'count') {
    const amount = Number(record.amount) > 0 ? Number(record.amount) : 1;
    return amount * pack * count;
  }
  return pack * count;
}

// 数の表示（整数はそのまま、小数は1桁まで）
export function fmtStock(n) {
  if (!Number.isFinite(n)) return '—';
  return Number.isInteger(n) ? String(n) : n.toFixed(1).replace(/\.0$/, '');
}
