import { test } from 'node:test';
import assert from 'node:assert/strict';
import { groupShoppingList, listQtyOf } from '../js/shopping.js';
import { summarize } from '../js/compare.js';

const TODAY = '2026-12-10';
const chicken = { id: 'chicken', name: '鶏むね肉', unitType: 'weight', compareAmount: 100 };
const milk = { id: 'milk', name: '牛乳', unitType: 'volume', compareAmount: 100 };
const udon = { id: 'udon', name: '冷凍うどん', unitType: 'count', countLabel: '食', compareAmount: 1 };
const egg = { id: 'egg', name: '卵', unitType: 'count', countLabel: '個', compareAmount: 1 };
const rec = (productId, storeId, price, amount, unit) => ({ id: `${productId}-${storeId}`, productId, storeId, date: '2026-12-01', price, taxIncluded: true, taxRate: 8, amount, unit, packCount: 1 });
const records = [
  rec('chicken', 'gyomu', 1160, 2, 'kg'), // 58.0
  rec('chicken', 'aeon', 219, 300, 'g'), // 73.0
  rec('milk', 'aeon', 198, 1, 'L'),
  rec('milk', 'gyomu', 215, 1, 'L'),
  rec('udon', 'gyomu', 198, 5, '食'),
];
const products = { chicken, milk, udon, egg };
const summaryOf = (id) => summarize(products[id], records.filter((r) => r.productId === id), { today: TODAY });

const item = (id, o) => ({ id, productId: null, name: '', checked: false, checkedAt: null, createdAt: '2026-12-09T00:00:00Z', ...o });
const items = [
  item('1', { productId: 'chicken' }),
  item('2', { productId: 'milk' }),
  item('3', { productId: 'udon' }),
  item('4', { productId: 'egg' }), // 記録なし
  item('5', { name: 'ティッシュ' }), // メモ
  item('6', { productId: 'milk', checked: true, checkedAt: '2026-12-10T01:00:00Z' }),
];

test('最安のお店ごとに分ける。品数の多いお店が先、記録がないものは最後', () => {
  const { groups, done, openCount } = groupShoppingList(items, summaryOf);
  assert.deepEqual(groups.map((g) => g.storeId), ['gyomu', 'aeon', null]);
  assert.deepEqual(groups[0].items.map((e) => e.item.id).sort(), ['1', '3']);
  assert.deepEqual(groups[1].items.map((e) => e.item.id), ['2']);
  assert.deepEqual(groups[2].items.map((e) => e.summary?.product?.name || e.item.name), ['ティッシュ', '卵']);
  assert.equal(done.length, 1);
  assert.equal(openCount, 5);
  assert.equal(groups[0].items.find((e) => e.item.id === '1').best.storeId, 'gyomu');
});

test('いまいるお店のまとまりを先頭に。最安でないお店にいるときは、そこの値段もわかる', () => {
  const { groups } = groupShoppingList(items, summaryOf, { hereStoreId: 'aeon' });
  assert.deepEqual(groups.map((g) => g.storeId), ['aeon', 'gyomu', null]);
  const chickenEntry = groups[1].items.find((e) => e.item.id === '1');
  assert.equal(chickenEntry.here.storeId, 'aeon');
  assert.ok(Math.abs(chickenEntry.here.rankPrice - 73) < 1e-9);
  const udonEntry = groups[1].items.find((e) => e.item.id === '3');
  assert.equal(udonEntry.here, null, 'イオンでのうどんの記録はない');
});

test('空のリスト', () => {
  assert.deepEqual(groupShoppingList([], summaryOf), { groups: [], done: [], openCount: 0 });
});

test('まとまりの中の並び順を変えられる（商品の並び順にそろえる）', () => {
  const byCreated = (a, b) => (b.item.createdAt || '').localeCompare(a.item.createdAt || '');
  const list = [
    item('x', { productId: 'chicken', createdAt: '2026-12-01T00:00:00Z' }),
    item('y', { productId: 'udon', createdAt: '2026-12-05T00:00:00Z' }),
  ];
  assert.deepEqual(groupShoppingList(list, summaryOf).groups[0].items.map((e) => e.item.id), ['x', 'y'], 'ふつうは名前順（鶏むね肉 → 冷凍うどん）');
  assert.deepEqual(groupShoppingList(list, summaryOf, { compare: byCreated }).groups[0].items.map((e) => e.item.id), ['y', 'x']);
});

test('買う数（昔の項目には数がないので 1）', () => {
  assert.equal(listQtyOf({ qty: 3 }), 3);
  assert.equal(listQtyOf({}), 1);
  assert.equal(listQtyOf({ qty: 0 }), 1);
  assert.equal(listQtyOf({ qty: '2' }), 2);
  assert.equal(listQtyOf(null), 1);
});
