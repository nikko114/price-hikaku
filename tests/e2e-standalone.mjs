// ホーム画面のアプリ（standalone）の画面テスト（Playwright + Chromium）
// ブラウザの履歴を増やさず、「戻る」はアプリの中で持つ（iPhone の左端スワイプの「戻る」が起きないように）
// navigator.standalone = true にして、ホーム画面から開いたときと同じにする
// 使い方:
//   python3 -m http.server 8000 &
//   node tests/e2e-standalone.mjs
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const BASE = process.env.BASE || 'http://127.0.0.1:8000/';

const now = new Date().toISOString();
const NAMES = ['あんパン', 'いちご', 'うどん', 'えのき', 'おから', 'かまぼこ', 'きゅうり', 'くるみ', 'けずり節', 'こんにゃく', 'さつまいも', 'しめじ', 'すいか', 'せんべい', 'そば'];
const products = NAMES.map((name, i) => ({ id: `p${i}`, name, category: '', unitType: 'count', countLabel: '個', compareAmount: 1, taxRate: 8, imageId: null, memo: '', createdAt: now, updatedAt: now }));
const stores = [{ id: 'aeon', name: 'イオン 〇〇店', chain: 'イオン', priceInput: 'incl', lat: null, lng: null, createdAt: now, updatedAt: now }];

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: 'ja-JP' });
await context.addInitScript((data) => {
  Object.defineProperty(window.navigator, 'standalone', { get: () => true }); // ホーム画面から開いた
  if (localStorage.getItem('ph.v1.products')) return;
  localStorage.setItem('ph.v1.products', JSON.stringify(data.products));
  localStorage.setItem('ph.v1.stores', JSON.stringify(data.stores));
  localStorage.setItem('ph.v1.settings', JSON.stringify({ productSort: 'name' }));
}, { products, stores });
const page = await context.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
page.on('console', (m) => {
  if (m.type() === 'error') errors.push(`console: ${m.text()}`);
});
const step = (msg) => console.log(`• ${msg}`);
const hash = () => page.evaluate(() => location.hash || '#/');
const historyLength = () => page.evaluate(() => history.length);
const scrollY = () => page.evaluate(() => Math.round(window.scrollY));
const waitHash = (h) => page.waitForFunction((x) => (location.hash || '#/') === x, h);

// 指で横になぞる（タッチイベントを合成）
async function swipe(dx, { x0 = 195, y = 420 } = {}) {
  await page.evaluate(async ({ dx, x0, y }) => {
    const target = document.elementFromPoint(x0, y);
    const touch = (x) => new Touch({ identifier: 1, target, clientX: x, clientY: y, pageX: x, pageY: y + window.scrollY });
    const fire = (type, x, ended = false) => {
      const t = touch(x);
      target.dispatchEvent(new TouchEvent(type, { touches: ended ? [] : [t], targetTouches: ended ? [] : [t], changedTouches: [t], bubbles: true, cancelable: true }));
    };
    fire('touchstart', x0);
    for (let i = 1; i <= 8; i += 1) {
      fire('touchmove', x0 + (dx * i) / 8);
      await new Promise((r) => setTimeout(r, 16));
    }
    fire('touchend', x0 + dx, true);
  }, { dx, x0, y });
  await page.waitForTimeout(150);
}

await page.goto(BASE);
await page.waitForSelector('.view .list a.row');
assert.equal(await page.evaluate(() => navigator.standalone), true);
const len0 = await historyLength();

step('商品 → 商品ページ: ブラウザの履歴は増えない');
await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight)); // いちばん下（最後の商品が見える）
await page.waitForTimeout(100);
const y0 = await scrollY();
assert.ok(y0 > 100, `スクロールできる長さがある: ${y0}`);
await page.click('.view .list a.row[href="#/products/p14"]');
await waitHash('#/products/p14');
assert.equal(await page.evaluate(() => window.scrollY), 0, '新しい画面は上から');
assert.equal(await historyLength(), len0, '履歴を増やさない（OS の「戻る」で戻る先がない）');

step('左上の「戻る」で、前の画面のスクロール位置に戻る');
await page.click('[data-action="back"]');
await waitHash('#/');
await page.waitForSelector('.view .list a.row');
assert.equal(await scrollY(), y0);

step('記録のフォームを開いてやめる → 商品ページ → 戻る → 商品一覧');
await page.click('.view .list a.row[href="#/products/p10"]');
await waitHash('#/products/p10');
await page.click('a[href^="#/record?product=p10"]');
await page.waitForSelector('[data-act="cancel"]');
await page.click('[data-act="cancel"]');
await waitHash('#/products/p10');
await page.click('[data-action="back"]');
await waitHash('#/');
assert.equal(await historyLength(), len0);

step('右スワイプで戻る（左端から始めても、アプリのスワイプとして動く）');
await page.click('.view .list a.row[href="#/products/p10"]');
await waitHash('#/products/p10');
await swipe(220, { x0: 2 });
await waitHash('#/');
assert.equal(await historyLength(), len0);

step('下のタブ・上の切り替え・横スワイプでも履歴は増えない');
await page.click('#tabbar [data-tab="stores"]');
await waitHash('#/stores');
await page.click('#tabbar [data-tab="products"]');
await waitHash('#/');
await page.click('.seg-tabs a[href="#/list"]');
await waitHash('#/list');
await swipe(-220);
await waitHash('#/stock');
assert.equal(await historyLength(), len0);

step('読み込み直しても（更新など）、戻る先は覚えている');
await page.click('#tabbar [data-tab="stores"]');
await page.click('.view .list a.row');
await page.waitForFunction(() => location.hash.startsWith('#/stores/aeon'));
await page.reload();
await page.waitForSelector('[data-action="back"]');
await page.click('[data-action="back"]');
await waitHash('#/stores');

step('商品を消したら最初の画面に戻り、消した商品へは戻れない');
await page.click('#tabbar [data-tab="products"]');
await page.click('.view .list a.row[href="#/products/p0"]');
await page.click('a[href="#/products/p0/edit"]');
await page.click('[data-act="delete"]');
await page.click('dialog .dialog-btn.is-danger');
await waitHash('#/');
assert.equal(await page.locator('[data-action="back"]').count(), 0);
await swipe(220); // 一覧（いちばん左）なので何もしない
assert.equal(await hash(), '#/');
assert.equal(await historyLength(), len0);
assert.equal(await page.evaluate(() => JSON.parse(sessionStorage.getItem('ph.navStack.v1')).length), 1);

await browser.close();
if (errors.length) {
  console.error('エラーが出ました:\n' + errors.join('\n'));
  process.exit(1);
}
console.log('\nOK');
