// Phase 5 の画面テスト（Playwright + Chromium）
// ・バーコード: 偽のカメラ（バーコードを写した動画）で読み取り → 商品の呼び出し・登録
//   写真から読む・番号を入力・カメラが使えないとき
// ・値札・レシートの写真を記録に付ける（さっきの写真を使う・大きく見る）
// ・記録を CSV で書き出す、バックアップに記録の写真も入る
// ・サイズ違い（JAN 違い）: JAN ごとの内容量・サイズ別の比較、お店の中だけのバーコードは使えない
// ・長押しのメニューを出さない
// 使い方:
//   python3 -m http.server 8000 &
//   node tests/e2e-phase5.mjs
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { deflateSync } from 'node:zlib';
import assert from 'node:assert/strict';
import { eanModules, eanCheckDigit } from '../js/barcode.js';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const BASE = process.env.BASE || 'http://127.0.0.1:8000/';
const SHOTS = process.env.SHOTS || join(tmpdir(), 'price-hikaku-shots-phase5');
const WORK = join(tmpdir(), 'price-hikaku-phase5-files');
mkdirSync(SHOTS, { recursive: true });
mkdirSync(WORK, { recursive: true });

const CODE = '4901234567894'; // カメラに写っているバーコード
const PHOTO_CODE = '4549131970258'; // 写真に写っているバーコード
const IN_STORE = `200000101010${eanCheckDigit('200000101010')}`; // お店の中だけのバーコード（量り売りなど）
const SOAP_BODY = '4512345678906'; // 洗剤の本体
const SOAP_REFILL = `490000000001${eanCheckDigit('490000000001')}`; // 洗剤の詰め替え
const entry = (code, amount = null, unit = null, packCount = null, label = '') => ({ code, amount, unit, packCount, label });

// ---- バーコードの画像（明るさ）を作る ----
function barcodeLuma(code, { width, height, module, cy, barHeight, angle = 0 }) {
  const bits = eanModules(code);
  const total = bits.length * module;
  const ca = Math.cos((angle * Math.PI) / 180);
  const sa = Math.sin((angle * Math.PI) / 180);
  const out = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const px = x + 0.5 - width / 2;
      const py = y + 0.5 - cy;
      const u = px * ca + py * sa + total / 2;
      const v = -px * sa + py * ca;
      const mi = Math.floor(u / module);
      const dark = Math.abs(v) < barHeight / 2 && mi >= 0 && mi < bits.length && bits[mi];
      // 少しだけざらつかせる
      out[y * width + x] = (dark ? 40 : 210) + (((x * 7 + y * 13) % 11) - 5);
    }
  }
  return out;
}

// 偽のカメラ用の動画（Y4M・縦長）
function writeY4m(path, luma, width, height, frames = 10) {
  const header = Buffer.from(`YUV4MPEG2 W${width} H${height} F10:1 Ip A1:1 C420jpeg\n`);
  const chroma = Buffer.alloc((width / 2) * (height / 2), 128);
  const parts = [header];
  for (let i = 0; i < frames; i += 1) parts.push(Buffer.from('FRAME\n'), Buffer.from(luma), chroma, chroma);
  writeFileSync(path, Buffer.concat(parts));
}

// 白黒の PNG
function crc32(buf) {
  let c;
  let crc = 0xffffffff;
  for (let n = 0; n < buf.length; n += 1) {
    c = (crc ^ buf[n]) & 0xff;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function writePng(path, luma, width, height) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 0; // grayscale
  const raw = Buffer.alloc((width + 1) * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * (width + 1)] = 0;
    Buffer.from(luma.buffer, luma.byteOffset + y * width, width).copy(raw, y * (width + 1) + 1);
  }
  writeFileSync(path, Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
}

const VW = 720;
const VH = 1280;
const video = join(WORK, 'barcode.y4m');
writeY4m(video, barcodeLuma(CODE, { width: VW, height: VH, module: 4.5, cy: VH / 2, barHeight: 700, angle: 2 }), VW, VH);
// 写真: 横向きの大きな写真の中に、少し傾いた小さめのバーコード
const photo = join(WORK, 'barcode-photo.png');
writePng(photo, barcodeLuma(PHOTO_CODE, { width: 1600, height: 1200, module: 5, cy: 700, barHeight: 300, angle: -4 }), 1600, 1200);
// 値札の写真（バーコードなし）
const tag = join(WORK, 'price-tag.png');
writePng(tag, Uint8Array.from({ length: 400 * 300 }, (_, i) => ((i % 400) > 50 && (i % 400) < 350 && Math.floor(i / 400) > 80 && Math.floor(i / 400) < 220 ? 30 : 235)), 400, 300);

const now = new Date().toISOString();
const store = { id: 's1', name: 'イオン テスト店', chain: 'イオン', lat: null, lng: null, osmId: null, memo: '', priceInput: 'incl', createdAt: now, updatedAt: now };
const milk = { id: 'p1', name: '牛乳', category: '卵・乳製品', unitType: 'volume', compareAmount: 100, taxRate: 8, imageId: null, memo: '', createdAt: now, updatedAt: now };

const browser = await chromium.launch({
  args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${video}`],
});
const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'ja-JP', acceptDownloads: true });
await context.grantPermissions(['camera'], { origin: BASE });
await context.addInitScript((data) => {
  if (localStorage.getItem('ph.v1.products')) return;
  localStorage.setItem('ph.v1.products', JSON.stringify(data.products));
  localStorage.setItem('ph.v1.stores', JSON.stringify(data.stores));
  localStorage.setItem('ph.v1.records', JSON.stringify([]));
  localStorage.setItem('ph.v1.settings', JSON.stringify({ onlineStoreSearch: false }));
  localStorage.setItem('ph.v1.meta', JSON.stringify({ installHintDismissed: true, backupHintSnoozedAt: new Date().toISOString(), persistRequested: true }));
}, { products: [milk], stores: [store] });
const page = await context.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
page.on('console', (m) => {
  if (m.type() === 'error') errors.push(`console: ${m.text()}`);
});
const step = (msg) => console.log(`• ${msg}`);
const shot = (name) => page.screenshot({ path: join(SHOTS, `${name}.png`) });
const stored = (key) => page.evaluate((k) => JSON.parse(localStorage.getItem(`ph.v1.${k}`) || 'null'), key);
const scannerOpen = () => page.evaluate(() => !!document.querySelector('dialog.scanner[open]'));

await page.goto(`${BASE}#/`);
await page.waitForSelector('.search-btn[data-act="scan"]');

step('ホーム: バーコードを読む → まだ登録されていない → 記録の画面へ');
await page.click('.search-btn[data-act="scan"]');
await page.waitForSelector('dialog.scanner.is-live');
await shot('01-scanner');
await page.waitForSelector('.dialog-title', { timeout: 10000 });
assert.equal(await page.textContent('.dialog-title'), 'まだ登録されていないバーコードです');
assert.match(await page.textContent('.dialog-message'), new RegExp(CODE));
assert.equal(await scannerOpen(), false);
await shot('02-unknown');
await page.click('.dialog-btn.is-primary');
await page.waitForSelector('[data-ref="janLine"]');
assert.match(page.url(), /#\/record\?jan=4901234567894$/);
assert.match(await page.textContent('[data-ref="janLine"]'), /まだ登録されていないバーコードです/);

step('記録: 新しい商品として登録 → バーコードも商品に付く');
await page.fill('[data-ref="productQuery"]', 'おいしい牛乳');
await page.click('[data-act="new-product"]');
assert.match(await page.textContent('[data-ref="janLine"]'), /新しい商品にバーコードを登録します/);
await page.click('[data-pick-store="s1"]');
await page.fill('[data-ref="price"]', '258');
await page.fill('[data-ref="amount"]', '900');
await page.selectOption('[data-ref="unit"]', 'ml');
await shot('03-record-new');
await page.click('[data-act="save"]');
await page.waitForFunction(() => !location.hash.startsWith('#/record'));
let products = await stored('products');
const oishii = products.find((p) => p.name === 'おいしい牛乳');
assert.deepEqual(oishii.barcodes, [entry(CODE, 900, 'ml', 1)], 'バーコードに内容量も覚える');
let records = await stored('records');
assert.equal(records.length, 1);
assert.equal(records[0].jan, CODE);
assert.equal(records[0].productId, oishii.id);

step('ホーム: もう一度読む → その商品を開く。番号で検索もできる');
await page.goto(`${BASE}#/`);
await page.waitForSelector('.search-btn[data-act="scan"]');
await page.click('.search-btn[data-act="scan"]');
await page.waitForFunction((id) => location.hash.startsWith(`#/products/${id}?size=`), oishii.id, { timeout: 10000 });
await page.waitForSelector('.product-meta .jan-code');
assert.match(await page.textContent('.product-meta .jan-line'), new RegExp(`${CODE}900ml`));
await shot('04-product-by-scan');
await page.goto(`${BASE}#/`);
await page.fill('[data-ref="q"]', '4901234');
await page.waitForFunction(() => document.querySelectorAll('[data-ref="list"] li[data-key^="product:"]').length === 1);
assert.match(await page.textContent('[data-ref="list"]'), /おいしい牛乳/);
await page.fill('[data-ref="q"]', '');

step('記録: バーコードで呼び出す → 量は前回と同じ。値札の写真を付ける');
await page.goto(`${BASE}#/record?store=s1`);
await page.waitForSelector('[data-act="scan"]');
await page.click('[data-act="scan"]');
await page.waitForFunction(() => document.querySelector('[data-ref="product"] .picked .row-title')?.textContent === 'おいしい牛乳', null, { timeout: 10000 });
assert.equal(await page.inputValue('[data-ref="amount"]'), '900');
assert.equal(await page.inputValue('[data-ref="unit"]'), 'ml');
assert.equal(await page.$eval('[data-ref="janLine"]', (e) => e.textContent.includes('登録します')), false);
await page.fill('[data-ref="price"]', '248');
await page.setInputFiles('[data-ref="recordPhoto"]', tag);
await page.waitForSelector('[data-ref="photoBox"] .thumb.has-img img[src^="blob:"]');
await page.click('[data-act="view-photo"]');
await page.waitForSelector('dialog.photo-viewer[open] img');
await page.waitForFunction(() => document.querySelector('dialog.photo-viewer img').naturalWidth > 0);
await shot('05-photo-viewer');
await page.click('dialog.photo-viewer [data-act="close"]');
await page.waitForFunction(() => !document.querySelector('dialog.photo-viewer'));
await shot('06-record-with-photo');
await page.click('[data-act="save-continue"]');
await page.waitForSelector('[data-act="reuse-photo"]');
records = await stored('records');
assert.equal(records.length, 2);
const withPhoto = records.find((r) => r.price === 248);
assert.ok(withPhoto.photoId, '記録に写真が付く');
assert.equal(withPhoto.jan, CODE);
const imageKeys = await page.evaluate(() => new Promise((resolve) => {
  const req = indexedDB.open('price-hikaku');
  req.onsuccess = () => {
    const db = req.result;
    const tx = db.transaction(db.objectStoreNames[0], 'readonly');
    const r = tx.objectStore(db.objectStoreNames[0]).getAllKeys();
    r.onsuccess = () => resolve(r.result);
  };
}));
assert.ok(imageKeys.includes(withPhoto.photoId), '写真が保存されている');

step('続けて記録: さっきの写真（同じレシート）を使う');
await page.fill('[data-ref="productQuery"]', '牛乳');
await page.click('[data-pick-product="p1"]');
await page.fill('[data-ref="price"]', '198');
await page.fill('[data-ref="amount"]', '1');
await page.selectOption('[data-ref="unit"]', 'L');
await page.click('[data-act="reuse-photo"]');
await page.waitForSelector('[data-ref="photoBox"] [data-act="view-photo"]');
await page.click('[data-act="save"]');
await page.waitForFunction(() => !location.hash.startsWith('#/record'));
records = await stored('records');
assert.equal(records.find((r) => r.price === 198).photoId, withPhoto.photoId);
assert.equal(records.find((r) => r.price === 198).jan ?? null, null);

step('商品ページ: 写真ありの印 → 記録を開くと写真が出る');
await page.goto(`${BASE}#/products/${oishii.id}`);
await page.waitForSelector(`[data-key="record:${withPhoto.id}"] .photo-mark`);
await shot('07-product-records');
await page.click(`[data-key="record:${withPhoto.id}"] a`);
await page.waitForSelector('[data-ref="photoBox"] img[data-img]');
await page.waitForFunction(() => document.querySelector('[data-ref="photoBox"] img[data-img]')?.getAttribute('src'));
await page.click('[data-act="remove-record-photo"]');
await page.waitForSelector('[data-act="pick-record-photo"]');
assert.equal(await page.$('[data-act="reuse-photo"]'), null);
await page.click('[data-act="cancel"]');

step('スキャナー: 写真から読む・番号を入力・閉じる');
await page.goto(`${BASE}#/products/new`);
await page.waitForSelector('[data-act="scan-jan"]');
await page.fill('[data-ref="name"]', 'テスト商品');
await page.click('[data-seg="unitType"] [data-value="volume"]');
// カメラのほうが先に読まないように、ここからはカメラが許可されていないことにする
await page.evaluate(() => {
  navigator.mediaDevices.getUserMedia = () => Promise.reject(Object.assign(new Error('denied'), { name: 'NotAllowedError' }));
});
// 写真から
await page.click('[data-act="scan-jan"]');
await page.waitForSelector('dialog.scanner.no-camera');
assert.match(await page.textContent('dialog.scanner .scanner-msg'), /カメラが許可されていません/);
await shot('08-scanner-no-camera');
await page.setInputFiles('dialog.scanner [data-ref="file"]', photo);
await page.waitForFunction((c) => document.querySelector('.jan-list')?.textContent.includes(c), PHOTO_CODE, { timeout: 15000 });
// 記録のないバーコードは内容量が空 → 名前と内容量を入れる
assert.equal(await page.inputValue(`[data-jan="${PHOTO_CODE}"][data-jan-field="amount"]`), '');
await page.fill(`[data-jan="${PHOTO_CODE}"][data-jan-field="label"]`, '詰め替え');
await page.fill(`[data-jan="${PHOTO_CODE}"][data-jan-field="amount"]`, 'abc');
// 番号を入力（まちがい → 正しい番号）
await page.click('[data-act="scan-jan"]');
await page.waitForSelector('dialog.scanner.no-camera');
await page.click('dialog.scanner [data-act="type"]');
await page.fill('dialog.scanner [data-ref="typeInput"]', '4901234567895');
await page.press('dialog.scanner [data-ref="typeInput"]', 'Enter');
assert.match(await page.textContent('dialog.scanner .scanner-msg'), /番号が正しくありません/);
// お店の中だけのバーコード → 使えない（読み取り画面はそのまま）
await page.fill('dialog.scanner [data-ref="typeInput"]', IN_STORE);
await page.press('dialog.scanner [data-ref="typeInput"]', 'Enter');
assert.match(await page.textContent('dialog.scanner .scanner-msg'), /お店の中だけのバーコードです/);
assert.equal(await scannerOpen(), true);
await shot('09a-scanner-in-store');
await page.fill('dialog.scanner [data-ref="typeInput"]', '４９ ０１２３４ ５６７８９４');
await shot('09-scanner-type');
await page.press('dialog.scanner [data-ref="typeInput"]', 'Enter');
// ほかの商品のバーコード → 移すか聞く
await page.waitForSelector('.dialog-title');
assert.equal(await page.textContent('.dialog-title'), 'ほかの商品のバーコードです');
await page.click('.dialog-btn.is-primary');
await page.waitForFunction((c) => document.querySelector('.jan-list')?.textContent.includes(c), CODE);
// 閉じる
await page.click('[data-act="scan-jan"]');
await page.waitForSelector('dialog.scanner[open]');
await page.click('dialog.scanner [data-act="close"]');
await page.waitForFunction(() => !document.querySelector('dialog.scanner'));
// ほかの商品から移したバーコードは、その内容量が入る
assert.equal(await page.inputValue(`[data-jan="${CODE}"][data-jan-field="amount"]`), '900');
// 量の種類を変えても、入れた名前・内容量は残る（単位は量の種類に合わせる）
await page.click('[data-seg="unitType"] [data-value="weight"]');
assert.equal(await page.inputValue(`[data-jan="${PHOTO_CODE}"][data-jan-field="unit"]`), 'g');
await page.click('[data-seg="unitType"] [data-value="volume"]');
assert.equal(await page.inputValue(`[data-jan="${PHOTO_CODE}"][data-jan-field="label"]`), '詰め替え');
assert.equal(await page.inputValue(`[data-jan="${CODE}"][data-jan-field="amount"]`), '900');
assert.equal(await page.inputValue(`[data-jan="${PHOTO_CODE}"][data-jan-field="unit"]`), 'ml');
await page.$eval('.jan-list', (e) => e.scrollIntoView({ block: 'center' }));
await shot('10-product-form-barcodes');
// 内容量がおかしい → 保存しない
await page.click('[data-act="save"]');
await page.waitForFunction(() => document.activeElement?.dataset.janField === 'amount');
assert.match(page.url(), /#\/products\/new$/);
await page.fill(`[data-jan="${PHOTO_CODE}"][data-jan-field="amount"]`, '360');
await page.fill(`[data-jan="${PHOTO_CODE}"][data-jan-field="pack"]`, '2');
await page.click('[data-act="save"]');
await page.waitForFunction(() => /#\/products\/[^/]+$/.test(location.hash));
products = await stored('products');
assert.deepEqual(products.find((p) => p.name === 'テスト商品').barcodes, [entry(PHOTO_CODE, 360, 'ml', 2, '詰め替え'), entry(CODE, 900, 'ml', 1)], '移したバーコードは内容量も引き継ぐ');
assert.match(await page.textContent('.product-meta .jan-line'), /詰め替え 360ml×2/);
assert.deepEqual(products.find((p) => p.id === oishii.id).barcodes, [], '移したバーコードは前の商品から外れる');

step('スキャナー: ズーム・ライト（カメラが対応しているとき）');
await page.evaluate(() => {
  const c = document.createElement('canvas');
  c.width = 640;
  c.height = 480;
  const g = c.getContext('2d');
  g.fillStyle = '#888';
  g.fillRect(0, 0, 640, 480);
  window.__applied = [];
  navigator.mediaDevices.getUserMedia = async () => {
    const st = c.captureStream(10);
    const t = st.getVideoTracks()[0];
    t.getCapabilities = () => ({ zoom: { min: 1, max: 5 }, torch: true, focusMode: ['manual', 'continuous'] });
    t.applyConstraints = async (x) => {
      window.__applied.push(x);
    };
    setInterval(() => g.fillRect(0, 0, 2, 2), 100);
    return st;
  };
});
await page.goto(`${BASE}#/record`);
await page.waitForSelector('[data-act="scan"]');
await page.click('[data-act="scan"]');
await page.waitForSelector('dialog.scanner.is-live [data-act="zoom"]:not([hidden])');
assert.equal(await page.textContent('dialog.scanner [data-act="zoom"]'), '2×');
assert.equal(await page.isVisible('dialog.scanner [data-act="torch"]'), true);
await shot('13-scanner-tools');
await page.click('dialog.scanner [data-act="zoom"]');
assert.equal(await page.textContent('dialog.scanner [data-act="zoom"]'), '1×');
await page.click('dialog.scanner [data-act="torch"]');
assert.equal(await page.getAttribute('dialog.scanner [data-act="torch"]', 'aria-pressed'), 'true');
assert.deepEqual(await page.evaluate(() => window.__applied), [
  { advanced: [{ focusMode: 'continuous', zoom: 2 }] },
  { advanced: [{ zoom: 1 }] },
  { advanced: [{ torch: true }] },
]);
await page.click('dialog.scanner [data-act="close"]');
await page.waitForFunction(() => !document.querySelector('dialog.scanner'));

step('設定: 記録を CSV で書き出す');
await page.goto(`${BASE}#/settings`);
await page.waitForSelector('[data-act="csv"]');
const [download] = await Promise.all([page.waitForEvent('download'), page.click('[data-act="csv"]')]);
assert.match(download.suggestedFilename(), /^price-hikaku-records-\d{4}-\d{2}-\d{2}\.csv$/);
const csvPath = join(WORK, 'records.csv');
await download.saveAs(csvPath);
const csv = readFileSync(csvPath, 'utf8');
assert.ok(csv.startsWith('﻿日付,商品,'));
const lines = csv.trim().split('\r\n');
assert.equal(lines.length, 4);
assert.ok(lines.some((l) => l.includes('おいしい牛乳') && l.includes(CODE) && l.includes('あり')));

step('設定: バックアップに記録の写真も入る');
await page.click('[data-act="prepare"]');
await page.waitForSelector('[data-act="download"]');
const [bk] = await Promise.all([page.waitForEvent('download'), page.click('[data-act="download"]')]);
const bkPath = join(WORK, 'backup.json');
await bk.saveAs(bkPath);
const backup = JSON.parse(readFileSync(bkPath, 'utf8'));
assert.ok(backup.images.some((im) => im.id === withPhoto.photoId), 'バックアップに記録の写真');
assert.ok(backup.data.products.some((p) => (p.barcodes || []).some((e) => e.code === CODE)));
await shot('11-settings');

step('サイズ違い: サイズごとに比べる・サイズで絞る・読み取ると内容量が入る');
const day = (n) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
await page.evaluate(({ soap, recs, store2 }) => {
  const ps = JSON.parse(localStorage.getItem('ph.v1.products'));
  localStorage.setItem('ph.v1.products', JSON.stringify([...ps, soap]));
  const ss = JSON.parse(localStorage.getItem('ph.v1.stores'));
  localStorage.setItem('ph.v1.stores', JSON.stringify([...ss, store2]));
  const rs = JSON.parse(localStorage.getItem('ph.v1.records'));
  localStorage.setItem('ph.v1.records', JSON.stringify([...rs, ...recs]));
}, {
  soap: {
    id: 'soap', name: '洗たく洗剤', category: '日用品', unitType: 'volume', compareAmount: 100, taxRate: 10, imageId: null, memo: '', createdAt: now, updatedAt: now,
    barcodes: [entry(SOAP_BODY, 400, 'ml', 1, '本体'), entry(SOAP_REFILL, 360, 'ml', 1, '詰め替え')],
  },
  store2: { ...store, id: 's2', name: 'ドラッグストア テスト店', chain: '' },
  recs: [
    { id: 'w1', productId: 'soap', storeId: 's1', date: day(1), price: 400, taxIncluded: true, taxRate: 10, amount: 400, unit: 'ml', packCount: 1, isSale: false, jan: SOAP_BODY, createdAt: now, updatedAt: now }, // 100
    { id: 'w2', productId: 'soap', storeId: 's1', date: day(3), price: 288, taxIncluded: true, taxRate: 10, amount: 360, unit: 'ml', packCount: 1, isSale: false, jan: SOAP_REFILL, createdAt: now, updatedAt: now }, // 80
    { id: 'w3', productId: 'soap', storeId: 's2', date: day(2), price: 360, taxIncluded: true, taxRate: 10, amount: 400, unit: 'ml', packCount: 1, isSale: false, jan: null, createdAt: now, updatedAt: now }, // 本体 90
  ],
});
await page.goto(`${BASE}#/products/soap`);
await page.reload(); // 書きかえたデータを読み込み直す
await page.waitForSelector('.size-chips');
await page.waitForFunction(() => !document.querySelector('.view.is-entering, .view[class*="slide-from"]'));
assert.deepEqual(await page.$$eval('.size-chips .chip', (bs) => bs.map((b) => b.textContent)), ['すべてのサイズ', '本体 400ml', '詰め替え 360ml']);
// すべて: イオンは詰め替え（80円）、ドラッグストアは本体（90円）で比べる
assert.deepEqual(await page.$$eval('.rank-row .row-title', (xs) => xs.map((x) => x.textContent)), ['イオン テスト店', 'ドラッグストア テスト店']);
assert.deepEqual(await page.$$eval('.rank-row .size-tag', (xs) => xs.map((x) => x.textContent)), ['詰め替え 360ml', '本体 400ml']);
await shot('14-sizes-all');
// 本体だけ: ドラッグストア（90円）がイオン（100円）より安い
await page.click('.size-chips [data-size="4512345678906"]');
assert.deepEqual(await page.$$eval('.rank-row .row-title', (xs) => xs.map((x) => x.textContent)), ['ドラッグストア テスト店', 'イオン テスト店']);
assert.equal(await page.$('.rank-row .size-tag'), null);
assert.match(await page.textContent('.section-note'), /本体 400ml の|本体 400mlの/);
assert.equal(await page.$$eval('[data-key^="record:"]', (xs) => xs.length), 2);
await shot('15-sizes-body');
// データが変わって描き直しても、選んだサイズのまま
await page.click('[data-act="list-add"]');
await page.waitForSelector('[data-act="list-remove"]');
assert.equal(await page.getAttribute('.size-chips [data-size="4512345678906"]', 'aria-pressed'), 'true');
// ?size= で開くと、そのサイズ
await page.goto(`${BASE}#/products/soap?size=${SOAP_REFILL}`);
await page.waitForSelector('.size-chips');
assert.equal(await page.getAttribute(`.size-chips [data-size="${SOAP_REFILL}"]`, 'aria-pressed'), 'true');
assert.deepEqual(await page.$$eval('.rank-row .row-title', (xs) => xs.map((x) => x.textContent)), ['イオン テスト店']);
// 買い物リスト: どのサイズが安いか
await page.goto(`${BASE}#/list`);
await page.waitForSelector('[data-ref="list"] .row-sub, .list .row-sub');
assert.match(await page.textContent('body'), /詰め替え 360ml/);
// 記録: 登録した内容量が入る（そのバーコードの記録がまだなくても）
await page.evaluate((code) => {
  const rs = JSON.parse(localStorage.getItem('ph.v1.records'));
  localStorage.setItem('ph.v1.records', JSON.stringify(rs.filter((r) => r.jan !== code)));
}, SOAP_REFILL);
await page.goto(`${BASE}#/record?jan=${SOAP_REFILL}&store=s2`);
await page.reload();
await page.waitForSelector('[data-ref="janLine"]');
assert.equal(await page.textContent('[data-ref="product"] .picked .row-title'), '洗たく洗剤');
assert.equal(await page.inputValue('[data-ref="amount"]'), '360');
assert.equal(await page.inputValue('[data-ref="unit"]'), 'ml');
assert.match(await page.textContent('[data-ref="janLine"]'), /詰め替え 360ml/);
await shot('16-record-size-prefill');
// お店の中だけのバーコードは、記録の画面でも使わない
await page.goto(`${BASE}#/record?jan=${IN_STORE}`);
await page.waitForSelector('[data-ref="productQuery"]');
assert.equal(await page.$('[data-ref="janLine"]'), null);

step('長押し: ボタンやリンクは文字を選べない・メニューを出さない。入力欄はそのまま');
await page.goto(`${BASE}#/`);
await page.waitForSelector('.search-btn[data-act="scan"]');
const press = await page.evaluate(() => {
  const fire = (el) => {
    const ev = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    el.dispatchEvent(ev);
    return ev.defaultPrevented;
  };
  const btn = document.querySelector('.search-btn');
  const link = document.querySelector('a[href^="#/products/"]');
  const input = document.querySelector('[data-ref="q"]');
  const sel = (el) => getComputedStyle(el).webkitUserSelect || getComputedStyle(el).userSelect;
  return { coarse: matchMedia('(pointer: coarse)').matches, btn: fire(btn), link: fire(link), input: fire(input), btnSel: sel(btn), linkSel: sel(link), inputSel: sel(input) };
});
assert.equal(press.coarse, true);
assert.deepEqual(press, { coarse: true, btn: true, link: true, input: false, btnSel: 'none', linkSel: 'none', inputSel: 'text' });

step('ダークモードのスキャナー（見た目）');
await page.emulateMedia({ colorScheme: 'dark' });
await page.goto(`${BASE}#/record`);
await page.waitForSelector('[data-act="scan"]');
await shot('12-record-dark');

assert.deepEqual(errors.filter((e) => !/denied|NotAllowedError/.test(e)), []);
await browser.close();
console.log(`OK（スクリーンショット: ${SHOTS}）`);
