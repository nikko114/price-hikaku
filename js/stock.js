// 家の在庫（DOM に触らない純粋関数）
// 在庫は商品ごとに持つ:
//   product.stock       家にある数（まだ数えていなければ 0 とみなす）
//   product.stockMin    これ以下になったら「少ない」（null なら知らせない）
//   product.stockHidden true なら在庫の一覧に出さない（「少ない」の知らせも出さない）
import { boughtCountOf } from './savings.js';

export function stockOf(product) {
  return Number.isFinite(product?.stock) ? product.stock : 0;
}

// 在庫の一覧に出す商品か
export function isStockShown(product) {
  return !!product && !product.stockHidden;
}

// 在庫の数え方: 個数で比べる商品はその数え方（個・ロール・枚…）、それ以外は「個」（パック・本・袋の数）
export function stockUnitOf(product) {
  return product?.unitType === 'count' ? product.countLabel || '個' : '個';
}

export function isLow(product) {
  return isStockShown(product) && Number.isFinite(product.stockMin) && stockOf(product) <= product.stockMin;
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
