import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildRecordsCsv, CSV_HEADER, csvFileName } from '../js/csv.js';

// かんたんな CSV の読み取り（テスト用）
function parseCsv(text) {
  const rows = [];
  let row = [];
  let cur = '';
  let q = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (q) {
      if (ch === '"' && text[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else if (ch === '"') q = false;
      else cur += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') {
      row.push(cur);
      cur = '';
    } else if (ch === '\r' && text[i + 1] === '\n') {
      row.push(cur);
      rows.push(row);
      row = [];
      cur = '';
      i += 1;
    } else cur += ch;
  }
  return rows;
}

const products = [
  { id: 'p1', name: '牛乳', category: '卵・乳製品', unitType: 'volume', compareAmount: 100, taxRate: 8 },
  { id: 'p2', name: '=HYPERLINK("http://x")', category: '', unitType: 'weight', compareAmount: 100, taxRate: 8 },
  { id: 'p3', name: '卵', category: '卵・乳製品', unitType: 'count', compareAmount: 1, countLabel: '個', taxRate: 8 },
];
const stores = [{ id: 's1', name: 'イオン 〇〇店', chain: 'イオン' }, { id: 's2', name: '業務スーパー, 駅前', chain: '' }];
const records = [
  { id: 'r1', productId: 'p1', storeId: 's1', date: '2026-12-01', price: 198, taxIncluded: true, taxRate: 8, amount: 1, unit: 'L', packCount: 1, jan: '4901234567894', photoId: 'img1', createdAt: '2026-12-01T10:00:00Z' },
  { id: 'r2', productId: 'p2', storeId: 's2', date: '2026-12-03', price: 300, taxIncluded: false, taxRate: 8, amount: 500, unit: 'g', packCount: 2, isSale: true, bought: true, boughtCount: 3, note: 'メモ "引用" と\n改行', createdAt: '2026-12-03T10:00:00Z' },
  { id: 'r3', productId: 'p3', storeId: 's1', date: '2026-12-02', price: 250, taxIncluded: true, taxRate: 8, amount: 10, unit: '個', createdAt: '2026-12-02T10:00:00Z' },
  { id: 'r4', productId: 'gone', storeId: 's1', date: '2026-12-05', price: 1, taxIncluded: true, amount: 1, unit: 'g' },
];

test('buildRecordsCsv: BOM・CRLF・見出し・新しい順', () => {
  const csv = buildRecordsCsv({ products, stores, records });
  assert.ok(csv.startsWith('\uFEFF'));
  assert.ok(csv.endsWith('\r\n'));
  const rows = parseCsv(csv.slice(1));
  assert.deepEqual(rows[0], CSV_HEADER);
  assert.equal(rows.length, 4); // 商品のない記録は出さない
  assert.deepEqual(rows.slice(1).map((r) => r[0]), ['2026-12-03', '2026-12-02', '2026-12-01']);
  for (const r of rows) assert.equal(r.length, CSV_HEADER.length);
});

test('buildRecordsCsv: 値と単価', () => {
  const rows = parseCsv(buildRecordsCsv({ products, stores, records }).slice(1));
  const col = (row, name) => row[CSV_HEADER.indexOf(name)];
  const milk = rows.find((r) => col(r, '商品') === '牛乳');
  assert.equal(col(milk, 'お店'), 'イオン 〇〇店');
  assert.equal(col(milk, 'チェーン'), 'イオン');
  assert.equal(col(milk, '単価(税込)'), '19.8');
  assert.equal(col(milk, '比べる単位'), '100ml');
  assert.equal(col(milk, 'JAN'), '4901234567894');
  assert.equal(col(milk, '写真'), 'あり');
  assert.equal(col(milk, '入力'), '税込');

  const other = rows.find((r) => col(r, '日付') === '2026-12-03');
  assert.equal(col(other, '商品'), `'=HYPERLINK("http://x")`); // 数式として動かない
  assert.equal(col(other, 'お店'), '業務スーパー, 駅前');
  assert.equal(col(other, '入力'), '税抜');
  assert.equal(col(other, '税込価格'), '324');
  assert.equal(col(other, '単価(税込)'), '32.4'); // 324円 / 1000g × 100g
  assert.equal(col(other, '入数'), '2');
  assert.equal(col(other, '特売'), '特売');
  assert.equal(col(other, '買った'), '買った');
  assert.equal(col(other, '買った数'), '3');
  assert.equal(col(other, 'メモ'), 'メモ "引用" と\n改行');

  const egg = rows.find((r) => col(r, '商品') === '卵');
  assert.equal(col(egg, '単価(税込)'), '25');
  assert.equal(col(egg, '比べる単位'), '1個');
  assert.equal(col(egg, '買った数'), '');
});

test('buildRecordsCsv: 記録がなくても見出しだけ / ファイル名', () => {
  const rows = parseCsv(buildRecordsCsv({ products: [], stores: [], records: [] }).slice(1));
  assert.equal(rows.length, 1);
  assert.equal(csvFileName('2026-12-11'), 'price-hikaku-records-2026-12-11.csv');
});
