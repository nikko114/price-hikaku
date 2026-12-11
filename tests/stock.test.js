import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stockOf, isStockShown, stockUnitOf, isLow, stockIncrementOf, fmtStock } from '../js/stock.js';

const egg = { id: 'egg', unitType: 'count', countLabel: '個', stock: 2, stockMin: 3 };
const tp = { id: 'tp', unitType: 'count', countLabel: 'ロール', stock: 8, stockMin: 4 };
const milk = { id: 'milk', unitType: 'volume', stock: 1, stockMin: null };
const chicken = { id: 'chicken', unitType: 'weight' };

test('在庫の数（数えていなければ 0）・一覧に出すか', () => {
  assert.equal(stockOf(egg), 2);
  assert.equal(stockOf(chicken), 0);
  assert.equal(stockOf({ stock: null }), 0, '前の版で「記録をやめた」商品も 0');
  assert.equal(stockOf(null), 0);
  assert.equal(isStockShown(chicken), true, 'ふつうは全部の商品を出す');
  assert.equal(isStockShown({ ...egg, stockHidden: true }), false);
  assert.equal(isStockShown(null), false);
});

test('数え方・少ないか', () => {
  assert.equal(stockUnitOf(egg), '個');
  assert.equal(stockUnitOf(tp), 'ロール');
  assert.equal(stockUnitOf(milk), '個');
  assert.equal(isLow(egg), true);
  assert.equal(isLow(tp), false);
  assert.equal(isLow(milk), false, '知らせる数がなければ少ないとは言わない');
  assert.equal(isLow({ ...tp, stock: 4 }), true, 'ちょうどその数でも少ない');
  assert.equal(isLow({ ...chicken, stockMin: 0 }), true, 'まだ数えていない（0）商品も、知らせる数が 0 なら少ない');
  assert.equal(isLow({ ...egg, stockHidden: true }), false, '一覧に出していない商品は知らせない');
});

test('「買った」記録で増える在庫の数', () => {
  // 卵10個入りを1つ → +10個
  assert.equal(stockIncrementOf({ amount: 10, unit: '個', packCount: 1, boughtCount: 1 }, egg), 10);
  // トイレットペーパー 12ロールを2つ → +24ロール
  assert.equal(stockIncrementOf({ amount: 12, unit: 'ロール', packCount: 1, boughtCount: 2 }, tp), 24);
  // 牛乳 1L を2本 → +2
  assert.equal(stockIncrementOf({ amount: 1, unit: 'L', packCount: 1, boughtCount: 2 }, milk), 2);
  // ヨーグルト 70g×4個 を1つ → +4
  assert.equal(stockIncrementOf({ amount: 70, unit: 'g', packCount: 4 }, chicken), 4);
});

test('fmtStock', () => {
  assert.equal(fmtStock(3), '3');
  assert.equal(fmtStock(2.5), '2.5');
  assert.equal(fmtStock(NaN), '—');
});
