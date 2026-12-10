// 家の在庫・横スワイプ・固定した上のバーの画面テスト（Playwright + Chromium）
// 使い方:
//   python3 -m http.server 8000 &
//   node tests/e2e-stock-swipe.mjs
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import assert from 'node:assert/strict';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const BASE = process.env.BASE || 'http://127.0.0.1:8000/';
const SHOTS = process.env.SHOTS || join(tmpdir(), 'price-hikaku-shots-stock');
mkdirSync(SHOTS, { recursive: true });

const now = new Date().toISOString();
const pad = (n) => String(n).padStart(2, '0');
const ago = (days) => {
  const d = new Date();
  d.setDate(d.getDate() - days);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
const product = (id, name, category, unitType, compareAmount, countLabel = null) => ({ id, name, category, unitType, countLabel, compareAmount, taxRate: 8, imageId: null, memo: '', createdAt: now, updatedAt: now });
const rec = (id, productId, storeId, daysAgo, price, amount, unit) => ({ id, productId, storeId, date: ago(daysAgo), price, taxIncluded: true, taxRate: 8, amount, unit, packCount: 1, isSale: false, note: '', createdAt: now, updatedAt: now });
const DATA = {
  stores: [
    { id: 'aeon', name: 'イオン 〇〇店', chain: 'イオン', priceInput: 'incl', lat: null, lng: null, createdAt: now, updatedAt: now },
    { id: 'gyomu', name: '業務スーパー 〇〇店', chain: '', priceInput: 'incl', lat: null, lng: null, createdAt: now, updatedAt: now },
  ],
  products: [
    product('egg', '卵', '卵・乳製品', 'count', 1, '個'),
    product('milk', '牛乳', '卵・乳製品', 'volume', 100),
    product('chicken', '鶏むね肉', '肉', 'weight', 100),
  ],
  records: [
    rec('r1', 'egg', 'aeon', 3, 258, 10, '個'),
    rec('r2', 'milk', 'aeon', 3, 198, 1, 'L'),
    rec('r3', 'chicken', 'gyomu', 20, 1160, 2, 'kg'),
    rec('r4', 'chicken', 'aeon', 5, 219, 300, 'g'),
  ],
};

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'ja-JP' });
await context.addInitScript((data) => {
  if (localStorage.getItem('ph.v1.products')) return;
  localStorage.setItem('ph.v1.products', JSON.stringify(data.products));
  localStorage.setItem('ph.v1.stores', JSON.stringify(data.stores));
  localStorage.setItem('ph.v1.records', JSON.stringify(data.records));
}, DATA);
const page = await context.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
page.on('console', (m) => {
  if (m.type() === 'error') errors.push(`console: ${m.text()}`);
});
const step = (msg) => console.log(`• ${msg}`);
const text = async (sel) => (await page.locator(sel).first().innerText()).replace(/\s+/g, ' ');
const productOf = (id) => page.evaluate((pid) => JSON.parse(localStorage.getItem('ph.v1.products')).find((p) => p.id === pid), id);
let shotNo = 0;
const shot = async (name) => {
  shotNo += 1;
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(250);
  await page.screenshot({ path: join(SHOTS, `${String(shotNo).padStart(2, '0')}-${name}.png`), fullPage: true });
};

// 指で横になぞる（タッチイベントを合成）
async function swipe(dx, { x0 = 195, y = 420, dy = 0, selector = null } = {}) {
  await page.evaluate(async ({ dx, x0, y, dy, selector }) => {
    let sx = x0;
    let sy = y;
    if (selector) {
      document.querySelector(selector).scrollIntoView({ block: 'center' }); // 画面の中に出してから
      const r = document.querySelector(selector).getBoundingClientRect();
      sx = r.left + r.width / 2;
      sy = r.top + r.height / 2;
    }
    const target = document.elementFromPoint(sx, sy);
    const touch = (x, yy) => new Touch({ identifier: 1, target, clientX: x, clientY: yy, pageX: x, pageY: yy + window.scrollY });
    const fire = (type, x, yy, ended = false) => {
      const t = touch(x, yy);
      target.dispatchEvent(new TouchEvent(type, { touches: ended ? [] : [t], targetTouches: ended ? [] : [t], changedTouches: [t], bubbles: true, cancelable: true }));
    };
    fire('touchstart', sx, sy);
    const steps = 8;
    for (let i = 1; i <= steps; i += 1) {
      fire('touchmove', sx + (dx * i) / steps, sy + (dy * i) / steps);
      await new Promise((r) => setTimeout(r, 16));
    }
    fire('touchend', sx + dx, sy + dy, true);
  }, { dx, x0, y, dy, selector });
  await page.waitForTimeout(150);
}
const hash = () => page.evaluate(() => location.hash || '#/');

await page.goto(BASE);
await page.waitForSelector('.seg-tabs');

// ================= 家の在庫 =================
step('在庫: 切り替えから開く（空）→ 商品をさがして記録をはじめる');
await page.click('.seg-tabs a[href="#/stock"]');
await page.waitForSelector('[data-ref="q"]');
assert.match(await text('.view'), /まだ在庫を記録している商品はありません/);
await page.fill('[data-ref="q"]', '卵');
await page.click('[data-track="egg"]');
await page.waitForSelector('.stock-row');
assert.equal((await productOf('egg')).stock, 0);

step('＋−で増減、数字をタップして直接入力');
await page.click('[data-stock-inc="egg"]');
await page.click('[data-stock-inc="egg"]');
await page.click('[data-stock-dec="egg"]');
await page.waitForFunction(() => JSON.parse(localStorage.getItem('ph.v1.products')).find((p) => p.id === 'egg').stock === 1);
page.once('dialog', (d) => d.accept('6'));
await page.click('[data-stock-set="egg"]');
await page.waitForFunction(() => JSON.parse(localStorage.getItem('ph.v1.products')).find((p) => p.id === 'egg').stock === 6);
assert.match(await text('.stock-row'), /卵 今日更新 .*6\s*個/);

step('商品ページ: 「これ以下で知らせる」→ 少ない印と、在庫タブの数');
await page.goto(`${BASE}#/products/egg`);
await page.waitForSelector('.stock-card');
assert.match(await text('.stock-card'), /家にある .*6\s*個/);
await page.selectOption('[data-ref="stockMin"]', '6');
await page.waitForSelector('.stock-card.is-low');
assert.match(await text('.seg-tabs, .stock-card'), /少ない/);
assert.equal((await productOf('egg')).stockMin, 6);

step('在庫の画面: 少なくなっているもの → 買い物リストへ');
await page.goto(`${BASE}#/stock`);
await page.waitForSelector('.stock-row.is-low');
assert.match(await text('.seg-tabs'), /在庫\s*1/);
await page.click('[data-stock-list="egg"]');
await page.waitForFunction(() => /リストに入っています/.test(document.querySelector(".stock-row.is-low").innerText));
await shot('stock');

step('買い物リスト: 在庫が少ないのにリストにないものを知らせる');
await page.goto(`${BASE}#/products/milk`);
await page.click('[data-act="stock-start"]');
await page.waitForSelector('[data-ref="stockMin"]');
await page.selectOption('[data-ref="stockMin"]', '1');
await page.goto(`${BASE}#/list`);
await page.waitForSelector('.notice');
assert.match(await text('.notice'), /家の在庫が少ないもの（1） 牛乳（あと0個）/);
await page.click('[data-act="add-low"]');
await page.waitForFunction(() => !document.querySelector('.notice'));
assert.equal(await page.locator('.list-item').count(), 2);

step('「買った」記録で在庫に足す（卵10個入り → +10個）');
await page.goto(`${BASE}#/record?product=egg&store=aeon`);
await page.waitForSelector('[data-ref="price"]');
await page.fill('[data-ref="price"]', '258');
assert.equal(await page.inputValue('[data-ref="amount"]'), '10');
await page.click('label[for="f-bought"]');
await page.waitForSelector('[data-ref="addStock"]');
assert.match(await text('[data-ref="stockBox"]'), /家の在庫に \+10個 する（いま 6個）/);
await page.click('[data-act="save"]');
await page.waitForFunction(() => JSON.parse(localStorage.getItem('ph.v1.products')).find((p) => p.id === 'egg').stock === 16);

step('商品一覧の行に 🏠');
await page.goto(BASE);
await page.waitForSelector('.view .list a.row');
assert.match(await text('.view .list a.row[href="#/products/egg"]'), /🏠 16個/);

step('在庫の記録をやめる');
await page.goto(`${BASE}#/products/egg`);
await page.click('[data-act="stock-stop"]');
await page.waitForSelector('[data-act="stock-start"]');
assert.equal((await productOf('egg')).stock, null);

// ================= 上のバー（固定） =================
step('上のバーは画面に固定（スクロールしても・中身はその下から）');
await page.goto(`${BASE}#/products/chicken`);
await page.waitForSelector('.chart-svg');
assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.appbar')).position), 'fixed');
const gap = await page.evaluate(() => document.querySelector('.view > .page').getBoundingClientRect().top - document.querySelector('.appbar').getBoundingClientRect().bottom);
assert.ok(gap >= -0.5, `中身が上のバーに隠れない（${gap}）`);
await page.evaluate(() => window.scrollTo(0, 400));
assert.equal(await page.evaluate(() => Math.round(document.querySelector('.appbar').getBoundingClientRect().top)), 0);

// ================= 横スワイプ =================
step('横スワイプ: 商品 → リスト → 在庫 → お店 → 電卓 → 設定（端では止まる）');
await page.goto(BASE);
await page.waitForSelector('.seg-tabs');
await swipe(150); // 左端で右へ → 何もしない
assert.equal(await hash(), '#/');
for (const next of ['#/list', '#/stock', '#/stores', '#/calc', '#/settings']) {
  await swipe(-200);
  await page.waitForFunction((h) => location.hash === h, next);
}
assert.equal(await page.getAttribute('#tabbar [data-tab="settings"]', 'aria-current'), 'page');
await swipe(-200); // 右端 → 何もしない
assert.equal(await hash(), '#/settings');
await swipe(200);
await page.waitForFunction(() => location.hash === '#/calc');

step('短いなぞり・縦のスクロール・画面の端・入力欄の上では切り替えない');
await page.goto(`${BASE}#/stores`);
await page.waitForSelector('.view');
await swipe(-40); // 短い
assert.equal(await hash(), '#/stores');
await swipe(-120, { dy: 300 }); // 縦に大きく
assert.equal(await hash(), '#/stores');
await swipe(-200, { x0: 380 }); // 右の端から
assert.equal(await hash(), '#/stores');
await page.goto(`${BASE}#/calc`);
await page.waitForSelector('[data-k="price"]');
await swipe(-200, { selector: '[data-k="price"][data-i="0"]' });
assert.equal(await hash(), '#/calc');

step('グラフの上では日付を選ぶ（切り替えない）');
await page.goto(`${BASE}#/products/chicken`);
await page.waitForSelector('.chart-svg');
await swipe(-150, { selector: '.chart-svg' });
assert.equal(await hash(), '#/products/chicken');

step('詳しい画面では右スワイプで戻る。入力フォームでは何もしない');
await page.goto(`${BASE}#/stores`);
await page.waitForSelector('.view .list a.row');
await page.click('.view .list a.row');
await page.waitForFunction(() => location.hash.startsWith('#/stores/'));
await swipe(200);
await page.waitForFunction(() => location.hash === '#/stores');
await page.click('#tabbar [data-tab="record"]');
await page.waitForSelector('[data-ref="productQuery"]');
await swipe(200);
await swipe(-200);
assert.equal(await hash(), '#/record');

await browser.close();
if (errors.length) {
  console.error('エラーが出ました:\n' + errors.join('\n'));
  process.exit(1);
}
console.log(`\nOK（スクリーンショット: ${SHOTS}）`);
