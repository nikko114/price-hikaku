import { test } from 'node:test';
import assert from 'node:assert/strict';
import { productComparator, normalizeSort, PRODUCT_SORTS } from '../js/sorting.js';

const p = (id, name, createdAt) => ({ id, name, createdAt });
const products = [
  p('a', 'たまご', '2026-12-01T00:00:00Z'),
  p('b', '牛乳', '2026-12-03T00:00:00Z'),
  p('c', 'うどん', '2026-12-05T00:00:00Z'),
  p('d', 'あんぱん', '2026-12-02T00:00:00Z'),
];
const latest = {
  a: { date: '2026-12-09', createdAt: '2026-12-09T10:00:00Z' },
  b: { date: '2026-12-09', createdAt: '2026-12-09T12:00:00Z' },
  d: { date: '2026-12-04', createdAt: '2026-12-04T00:00:00Z' },
};
const order = (sort) => [...products].sort(productComparator(sort, (x) => latest[x.id] || null)).map((x) => x.id);

test('最近の記録順: 新しい記録の日付 → 同じ日なら後で記録したもの → 記録のない商品は後ろ（登録が新しい順）', () => {
  assert.deepEqual(order('recent'), ['b', 'a', 'd', 'c']);
});

test('名前順・登録が新しい順', () => {
  assert.deepEqual(order('name'), ['d', 'c', 'a', 'b']);
  assert.deepEqual(order('created'), ['c', 'b', 'd', 'a']);
});

test('知らない値は「最近の記録順」', () => {
  assert.equal(normalizeSort('???'), 'recent');
  assert.equal(normalizeSort(undefined), 'recent');
  assert.deepEqual(order('???'), order('recent'));
  assert.deepEqual(PRODUCT_SORTS.map(([v]) => v), ['recent', 'name', 'created']);
});
