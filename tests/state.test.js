// state.js（保存まわり）のテスト。localStorage はメモリ上の代わりを使う
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

const mem = new Map();
globalThis.localStorage = {
  getItem: (k) => (mem.has(k) ? mem.get(k) : null),
  setItem: (k, v) => mem.set(k, String(v)),
  removeItem: (k) => mem.delete(k),
};

const state = await import('../js/state.js');
const { findDuplicateStores } = await import('../js/dedupe.js');
const saved = (name) => JSON.parse(mem.get(`ph.v1.${name}`) || 'null');

const t = '2026-12-01T00:00:00.000Z';
function seed() {
  mem.clear();
  mem.set('ph.v1.stores', JSON.stringify([
    { id: 'a1', name: 'イオン 〇〇店', chain: 'イオン', lat: null, lng: null, osmId: null, memo: '火曜が特売', createdAt: t, updatedAt: t },
    { id: 'a2', name: 'イオン〇〇店', chain: '', lat: 35, lng: 135, osmId: 'way/1', memo: '', createdAt: t, updatedAt: t },
    { id: 'g', name: '業務スーパー', chain: '', lat: null, lng: null, osmId: null, memo: '', createdAt: t, updatedAt: t },
  ]));
  mem.set('ph.v1.products', JSON.stringify([
    { id: 'p1', name: '鶏むね肉', category: '肉', unitType: 'weight', compareAmount: 100, taxRate: 8, createdAt: t, updatedAt: t },
    { id: 'p2', name: '豚こま', category: '肉', unitType: 'weight', compareAmount: 100, taxRate: 8, createdAt: t, updatedAt: t },
    { id: 'p3', name: '牛乳', category: '卵・乳製品', unitType: 'volume', compareAmount: 100, taxRate: 8, createdAt: t, updatedAt: t },
  ]));
  mem.set('ph.v1.records', JSON.stringify([
    { id: 'r1', productId: 'p1', storeId: 'a1', date: '2026-12-01', price: 200, amount: 300, unit: 'g', createdAt: t, updatedAt: t },
    { id: 'r2', productId: 'p1', storeId: 'a2', date: '2026-12-02', price: 210, amount: 300, unit: 'g', createdAt: t, updatedAt: t },
    { id: 'r3', productId: 'p3', storeId: 'g', date: '2026-12-02', price: 198, amount: 1, unit: 'L', createdAt: t, updatedAt: t },
  ]));
  state.init();
}
beforeEach(seed);

test('mergeStores: 記録を移して片方を消す。足りない情報は補う。元に戻せる', () => {
  const undo = state.mergeStores('a2', 'a1');
  assert.deepEqual(state.stores().map((s) => s.id).sort(), ['a1', 'g']);
  assert.deepEqual(state.records().filter((r) => r.storeId === 'a1').map((r) => r.id).sort(), ['r1', 'r2']);
  const a1 = state.store('a1');
  assert.equal(a1.name, 'イオン 〇〇店', '名前は残す方のまま');
  assert.equal(a1.chain, 'イオン');
  assert.equal(a1.lat, 35);
  assert.equal(a1.lng, 135);
  assert.equal(a1.osmId, 'way/1');
  assert.equal(a1.memo, '火曜が特売');
  assert.equal(saved('stores').length, 2, '保存もされている');
  undo();
  assert.deepEqual(state.stores().map((s) => s.id).sort(), ['a1', 'a2', 'g']);
  assert.equal(state.record('r2').storeId, 'a2');
  assert.equal(state.store('a1').lat, null, '補った情報も元どおり');
  assert.equal(state.mergeStores('a1', 'a1')(), undefined, '同じお店どうしは何もしない');
});

test('findDuplicateStores: 空白や表記ゆれを無視して同じ名前、または同じ OSM の ID', () => {
  const pairs = findDuplicateStores([
    ...state.stores(),
    { id: 'x', name: 'ｾﾌﾞﾝ-ｲﾚﾌﾞﾝ 本町店' },
    { id: 'y', name: 'セブンイレブン本町店' },
    { id: 'z', name: 'まったく別', osmId: 'way/1' },
  ]);
  const ids = pairs.map(([a, b]) => [a.id, b.id].sort().join('+')).sort();
  assert.deepEqual(ids, ['a1+a2', 'a2+z', 'x+y']);
});

test('saveCategory: 追加・名前の変更（商品もいっしょに）・同じ名前はだめ', () => {
  state.saveCategory(null, { name: 'ペット用品', taxRate: 10, emoji: '🐶' });
  assert.ok(state.settings().categories.some((c) => c.name === 'ペット用品' && c.taxRate === 10 && c.emoji === '🐶'));
  state.saveCategory('肉', { name: 'お肉', taxRate: 8, emoji: '🥩' });
  const names = state.settings().categories.map((c) => c.name);
  assert.ok(names.includes('お肉') && !names.includes('肉'));
  assert.equal(names.indexOf('お肉'), 0, '並び順はそのまま');
  assert.deepEqual(state.products().filter((p) => p.category === 'お肉').map((p) => p.id), ['p1', 'p2']);
  assert.equal(state.product('p1').taxRate, 8);
  assert.throws(() => state.saveCategory(null, { name: '魚', taxRate: 8 }), /もうあります/);
  assert.throws(() => state.saveCategory('魚', { name: '  ' }), /カテゴリ名/);
  assert.equal(saved('settings').categories.find((c) => c.name === 'お肉').emoji, '🥩');
});

test('deleteCategory: 消すと商品は「カテゴリなし」に。元に戻すと位置も商品も戻る', () => {
  const before = state.settings().categories.map((c) => c.name);
  const undo = state.deleteCategory('肉');
  assert.ok(!state.settings().categories.some((c) => c.name === '肉'));
  assert.equal(state.product('p1').category, '');
  assert.equal(state.product('p3').category, '卵・乳製品');
  undo();
  assert.deepEqual(state.settings().categories.map((c) => c.name), before);
  assert.equal(state.product('p2').category, '肉');
});

test('買い物リスト: 同じ商品は1つ。チェック → 消す → 元に戻す', () => {
  const a = state.addToList({ productId: 'p1' });
  const again = state.addToList({ productId: 'p1' });
  assert.equal(again.id, a.id);
  state.addToList({ name: ' ティッシュ ' });
  assert.equal(state.listItems().length, 2);
  assert.equal(state.listItems()[1].name, 'ティッシュ');
  state.toggleListItem(a.id);
  assert.equal(state.listItemOfProduct('p1'), null, 'チェック済みは「入っている」に数えない');
  state.addToList({ productId: 'p1' }); // チェック済みをもう一度入れると、チェックが外れる
  assert.equal(state.listItemOfProduct('p1').id, a.id);
  state.toggleListItem(a.id);
  const undo = state.clearCheckedList();
  assert.equal(state.listItems().length, 1);
  undo();
  assert.equal(state.listItems().length, 2);
  // 商品を消すとリストからも消え、元に戻すと戻る
  const undoDel = state.deleteProduct('p1');
  assert.equal(state.listItems().filter((x) => x.productId === 'p1').length, 0);
  undoDel();
  assert.equal(state.listItems().filter((x) => x.productId === 'p1').length, 1);
});

test('在庫: まだ数えていなくても増減できる（0未満にはしない）・知らせる数・一覧に出さない', () => {
  assert.equal(state.product('p3').stock, undefined);
  state.adjustStock('p3', 2);
  assert.equal(state.product('p3').stock, 2, '数えていない商品は 0 から');
  assert.ok(state.product('p3').stockUpdatedAt);
  state.adjustStock('p3', -5);
  assert.equal(state.product('p3').stock, 0, '0 より小さくならない');
  state.adjustStock('p3', 1.25);
  assert.equal(state.product('p3').stock, 1.3, '小数は1桁に丸める');
  state.setStock('p3', 6);
  assert.equal(state.product('p3').stock, 6);
  assert.equal(state.setStock('p3', 'abc'), null, '数でなければ変えない');
  assert.equal(state.product('p3').stock, 6);
  state.setStockMin('p3', 1);
  assert.equal(state.product('p3').stockMin, 1);
  state.setStockMin('p3', '');
  assert.equal(state.product('p3').stockMin, null);
  state.setStockHidden('p3', true);
  assert.equal(state.product('p3').stockHidden, true);
  assert.equal(state.product('p3').stock, 6, '一覧に出さなくても数は残す');
  state.setStockHidden('p3', false);
  assert.equal(saved('products').find((p) => p.id === 'p3').stockHidden, false);
});

test('買い物リスト: 買う数（1〜99）。買ったものをもう一度入れると数を入れ直す', () => {
  const a = state.addToList({ productId: 'p1' });
  assert.equal(a.qty, 1);
  state.setListQty(a.id, 3);
  assert.equal(state.listItemOfProduct('p1').qty, 3);
  assert.equal(saved('list')[0].qty, 3);
  state.setListQty(a.id, 0);
  assert.equal(state.listItemOfProduct('p1').qty, 1, '0 以下は 1（外すのは removeListItem）');
  state.setListQty(a.id, 150);
  assert.equal(state.listItemOfProduct('p1').qty, 99);
  const before = mem.get('ph.v1.list');
  state.setListQty(a.id, 99);
  assert.equal(mem.get('ph.v1.list'), before, '同じ数なら保存し直さない');
  assert.equal(state.addToList({ productId: 'p1', qty: 5 }).qty, 99, '入っている商品はそのまま');
  state.toggleListItem(a.id);
  const again = state.addToList({ productId: 'p1', qty: 2 });
  assert.equal(again.id, a.id);
  assert.equal(again.checked, false);
  assert.equal(again.qty, 2);
  assert.equal(state.addToList({ name: 'ティッシュ' }).qty, 1);
});

const codes = (p) => (p.barcodes || []).map((e) => e.code);
const entry = (code, amount = null, unit = null, packCount = null, label = '') => ({ code, amount, unit, packCount: amount ? packCount ?? 1 : null, label });

test('バーコード: 記録を保存すると商品に付く（内容量も覚える）。ほかの商品に付いていたら移す', () => {
  state.saveRecord({ record: { productId: 'p3', storeId: 'g', date: '2026-12-05', price: 210, amount: 1, unit: 'L', packCount: 1, jan: '4901234567894' } });
  assert.deepEqual(state.product('p3').barcodes, [entry('4901234567894', 1, 'L')]);
  assert.equal(state.productByBarcode('4901234567894').id, 'p3');
  // 同じバーコードでもう一度 → 増えない。新しい記録の内容量で覚え直す
  state.saveRecord({ record: { productId: 'p3', storeId: 'a1', date: '2026-12-06', price: 220, amount: 900, unit: 'ml', packCount: 1, jan: '4901234567894' } });
  assert.deepEqual(state.product('p3').barcodes, [entry('4901234567894', 900, 'ml')]);
  assert.equal(state.latestRecordWithJan('4901234567894').date, '2026-12-06');
  assert.equal(state.latestRecordWithJan('0000000000000'), null);
  // 古い記録を直しただけなら、覚えているサイズは変えない
  const old = state.records().find((r) => r.date === '2026-12-05');
  state.saveRecord({ recordId: old.id, record: { ...old, amount: 2 } });
  assert.deepEqual(state.product('p3').barcodes, [entry('4901234567894', 900, 'ml')]);
  // 別の商品で使う → 移る（量の種類が違うサイズは消して、記録の内容量にする）
  state.updateProduct('p3', { barcodes: [{ ...entry('4901234567894', 900, 'ml'), label: '大' }] });
  state.saveRecord({ record: { productId: 'p1', storeId: 'g', date: '2026-12-06', price: 300, amount: 500, unit: 'g', packCount: 1, jan: '4901234567894' } });
  assert.deepEqual(state.product('p3').barcodes, []);
  assert.deepEqual(state.product('p1').barcodes, [entry('4901234567894', 500, 'g', 1, '大')]);
  assert.deepEqual(saved('products').find((p) => p.id === 'p1').barcodes, [entry('4901234567894', 500, 'g', 1, '大')]);
});

test('バーコード: 新しい商品と一緒に保存 / 商品の編集で付け替え', () => {
  const r = state.saveRecord({
    record: { productId: null, storeId: 'g', date: '2026-12-05', price: 98, amount: 10, unit: '個', packCount: 1, jan: '49123456' },
    newProduct: { name: '卵', unitType: 'count', compareAmount: 1, countLabel: '個', taxRate: 8 },
  });
  assert.deepEqual(state.product(r.productId).barcodes, [entry('49123456', 10, '個')]);
  assert.equal(r.jan, '49123456');
  state.updateProduct('p2', { barcodes: [entry('49123456', 300, 'g', 1, '小'), '4901234567894'] });
  assert.deepEqual(state.product(r.productId).barcodes, []);
  assert.equal(state.productByBarcode('49123456').id, 'p2');
  assert.deepEqual(state.product('p2').barcodes, [entry('49123456', 300, 'g', 1, '小'), entry('4901234567894')], '文字列でも受け付ける');
  const p = state.createProduct({ name: 'たまご', unitType: 'count', compareAmount: 1, barcodes: ['4901234567894'] });
  assert.deepEqual(codes(state.product('p2')), ['49123456']);
  assert.equal(state.productByBarcode('4901234567894').id, p.id);
  assert.equal(state.productByBarcode(''), null);
  // 量の種類を変えたら、合わなくなったサイズは消す
  state.updateProduct('p2', { unitType: 'volume' });
  assert.deepEqual(state.product('p2').barcodes, [entry('49123456', null, null, null, '小')]);
});

test('バーコード: v0.7.0 の文字列の形は読み込むときに直す', () => {
  mem.set('ph.v1.products', JSON.stringify([
    { id: 'p1', name: '洗剤', unitType: 'volume', compareAmount: 100, taxRate: 10, barcodes: ['4901234567894', 'abc', '4901234567894', '49123456'], createdAt: t, updatedAt: t },
    { id: 'p2', name: '豚こま', unitType: 'weight', compareAmount: 100, taxRate: 8, createdAt: t, updatedAt: t },
  ]));
  state.init();
  assert.deepEqual(state.product('p1').barcodes, [entry('4901234567894'), entry('49123456')]);
  assert.equal(state.product('p2').barcodes, undefined);
  assert.equal(state.productByBarcode('49123456').id, 'p1');
});

test('写真: 商品の写真と記録の写真（値札・レシート）が使用中', () => {
  state.updateProduct('p1', { imageId: 'imgP' });
  state.saveRecord({ recordId: 'r3', record: { ...state.record('r3'), photoId: 'imgR' } });
  assert.deepEqual([...state.referencedImageIds()].sort(), ['imgP', 'imgR']);
});
