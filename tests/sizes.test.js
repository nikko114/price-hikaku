import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeBarcodeEntries, normalizeProduct, barcodeCodes, barcodeEntry, sizeText, sameSize, recordSizeKey, hasSize,
} from '../js/sizes.js';

const E = (code, amount = null, unit = null, packCount = null, label = '') => ({ code, amount, unit, packCount, label });

test('normalizeBarcodeEntries: 古い文字列の形・おかしな値・重なり', () => {
  assert.deepEqual(normalizeBarcodeEntries(['4901234567894', 'x', 123, null, '4901234567894']), [E('4901234567894')]);
  assert.deepEqual(
    normalizeBarcodeEntries([{ code: '49123456', amount: '500', unit: 'ml', packCount: 0, label: '  ボトル  ' }]),
    [E('49123456', 500, 'ml', 1, 'ボトル')],
  );
  assert.deepEqual(normalizeBarcodeEntries([{ code: '49123456', amount: 500, unit: 'ml' }], 'weight'), [E('49123456')], '量の種類が違う');
  assert.deepEqual(normalizeBarcodeEntries([{ code: '49123456', amount: 0, unit: 'g', label: 'あ'.repeat(30) }])[0].label.length, 20);
  assert.deepEqual(normalizeBarcodeEntries([{ code: '49123456', amount: 2, unit: 'ロール', packCount: 12 }], 'count'), [E('49123456', 2, 'ロール', 12)]);
  assert.deepEqual(normalizeBarcodeEntries('x'), []);
});

test('normalizeProduct: 直す必要がなければ同じオブジェクト', () => {
  const p = { id: 'p', unitType: 'volume', barcodes: [E('49123456', 500, 'ml', 1, '')] };
  assert.equal(normalizeProduct(p), p);
  const q = { id: 'q', unitType: 'volume' };
  assert.equal(normalizeProduct(q), q);
  const old = { id: 'o', unitType: 'volume', barcodes: ['49123456'] };
  assert.deepEqual(normalizeProduct(old).barcodes, [E('49123456')]);
  assert.notEqual(normalizeProduct(old), old);
});

test('barcodeCodes / barcodeEntry / sizeText', () => {
  const p = { barcodes: [E('49123456', 360, 'ml', 1, '詰め替え'), E('4901234567894', 500, 'ml', 6, ''), E('4512345678906', null, null, null, '本体')] };
  assert.deepEqual(barcodeCodes(p), ['49123456', '4901234567894', '4512345678906']);
  assert.deepEqual(barcodeCodes({}), []);
  assert.equal(barcodeEntry(p, '4901234567894').packCount, 6);
  assert.equal(barcodeEntry(p, '0000'), null);
  assert.equal(sizeText(barcodeEntry(p, '49123456')), '詰め替え 360ml');
  assert.equal(sizeText(barcodeEntry(p, '4901234567894')), '500ml×6');
  assert.equal(sizeText(barcodeEntry(p, '4512345678906')), '本体');
  assert.equal(hasSize(barcodeEntry(p, '4512345678906')), false);
  assert.equal(sizeText(null), '');
});

test('sameSize / recordSizeKey', () => {
  assert.equal(sameSize({ amount: 1, unit: 'L' }, { amount: 1000, unit: 'ml', packCount: 1 }), true);
  assert.equal(sameSize({ amount: 500, unit: 'ml', packCount: 2 }, { amount: 1, unit: 'L' }), true);
  assert.equal(sameSize({ amount: 500, unit: 'ml' }, { amount: 500, unit: 'g' }), false);
  const p = { barcodes: [E('49123456', 360, 'ml', 1, '詰め替え')] };
  assert.equal(recordSizeKey({ jan: '4901234567894', amount: 360, unit: 'ml' }, p), '4901234567894');
  assert.equal(recordSizeKey({ jan: null, amount: 360, unit: 'ml', packCount: 1 }, p), '49123456');
  assert.equal(recordSizeKey({ amount: 400, unit: 'ml' }, p), '');
  assert.equal(recordSizeKey({ amount: 400, unit: 'ml' }, {}), '');
});
