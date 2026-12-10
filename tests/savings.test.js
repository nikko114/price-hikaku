import { test } from 'node:test';
import assert from 'node:assert/strict';
import { referencePrice, savingsOf, savingsSummary, prevMonth, treats, boughtCountOf } from '../js/savings.js';

const chicken = { id: 'chicken', name: '鶏むね肉', unitType: 'weight', compareAmount: 100 };
let seq = 0;
const rec = (storeId, date, price, amount, unit, o = {}) => ({
  id: `r${++seq}`, productId: 'chicken', storeId, date, price, taxIncluded: true, taxRate: 8, amount, unit, packCount: 1,
  isSale: false, createdAt: `${date}T00:00:${String(seq).padStart(2, '0')}Z`, ...o,
});
const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} ≒ ${b}`);

const history = [
  rec('aeon', '2026-11-20', 204, 300, 'g'), // 68.0
  rec('aeon', '2026-12-05', 219, 300, 'g'), // 73.0
  rec('aeon', '2026-12-01', 150, 300, 'g', { isSale: true }), // 50.0 特売 → 比べる相手には使わない
  rec('maru', '2026-08-01', 199, 250, 'g'), // 79.6 → 古すぎる（90日より前）
  rec('seiyu', '2026-12-08', 390, 500, 'g'), // 78.0
];

test('referencePrice: ほかのお店の、その日までの最新の通常価格の平均（古い・特売は使わない）', () => {
  const bought = rec('gyomu', '2026-12-10', 1160, 2, 'kg', { bought: true });
  const ref = referencePrice(bought, chicken, [...history, bought]);
  assert.equal(ref.stores, 2); // イオン 73.0 と 西友 78.0
  close(ref.price, (73 + 78) / 2);
  // 12/6 に買ったなら、西友（12/8）はまだなく、イオンは 12/5 の 73.0
  const earlier = rec('gyomu', '2026-12-06', 1160, 2, 'kg', { bought: true });
  const ref2 = referencePrice(earlier, chicken, history);
  assert.equal(ref2.stores, 1);
  close(ref2.price, 73);
  // ほかのお店の記録がなければ null
  assert.equal(referencePrice(bought, chicken, [bought]), null);
});

test('savingsOf: 浮いた額 = (相手の平均 − 買った単価) ÷ 比べる単位 × 買った量', () => {
  const bought = rec('gyomu', '2026-12-10', 1160, 2, 'kg', { bought: true }); // 58.0 を 2kg
  const s = savingsOf(bought, chicken, [...history, bought]);
  close(s.unitPrice, 58);
  close(s.saved, ((75.5 - 58) / 100) * 2000); // ¥350
  // 2パック買ったら2倍
  close(savingsOf({ ...bought, boughtCount: 2 }, chicken, history).saved, 700);
  // 高いお店で買ったらマイナス
  const pricey = rec('seiyu', '2026-12-10', 249, 300, 'g', { bought: true }); // 83.0。相手はイオン 73.0
  close(savingsOf(pricey, chicken, history).saved, ((73 - 83) / 100) * 300); // −¥30
  assert.equal(savingsOf(bought, chicken, [bought]).saved, null);
});

test('savingsSummary: 今月・先月・これまで。比べられない「買った」は数だけ', () => {
  const records = [
    ...history,
    // 買った記録も、ほかのお店から見れば比べる相手の値段になる
    rec('gyomu', '2026-12-10', 1160, 2, 'kg', { bought: true }), // 相手: イオン 73.0・西友 83.0（12/9）→ +400
    rec('seiyu', '2026-12-09', 249, 300, 'g', { bought: true }), // 相手: イオン 73.0・業務 58.0（11/25）→ −52.5
    rec('gyomu', '2026-11-25', 1160, 2, 'kg', { bought: true }), // 11月: 相手はイオン 68.0 → +200
    rec('gyomu', '2026-07-01', 1160, 2, 'kg', { bought: true }), // 比べる相手なし（マルエツは 8/1 で、あと）
    rec('aeon', '2026-12-10', 219, 300, 'g'), // 買っていない
  ];
  const products = { chicken };
  const sum = savingsSummary(records, (id) => products[id], { today: '2026-12-10' });
  assert.equal(sum.items.length, 3);
  assert.equal(sum.uncomparable, 1);
  close(sum.thisMonth.saved, 400 - 52.5);
  assert.equal(sum.thisMonth.count, 2);
  close(sum.lastMonth.saved, 200);
  close(sum.total.saved, 547.5);
  assert.deepEqual(sum.months.map((m) => m.ym), ['2026-12', '2026-11']);
  assert.equal(sum.items[0].record.date, '2026-12-10');
  const none = savingsSummary([], () => null, { today: '2026-01-15' });
  assert.equal(none.lastMonth.ym, '2025-12');
  assert.equal(none.total.saved, 0);
});

test('prevMonth / treats / boughtCountOf', () => {
  assert.equal(prevMonth('2026-12'), '2026-11');
  assert.equal(prevMonth('2026-01'), '2025-12');
  close(treats(1240).katsudon, 1.55);
  close(treats(1300).coffee, 10);
  assert.equal(boughtCountOf({}), 1);
  assert.equal(boughtCountOf({ boughtCount: 3 }), 3);
});
