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

// ブラウザ本来のタッチ入力（スクロールも本当に起きる）でなぞる。hold: true なら指を離さずに止める
const cdp = await context.newCDPSession(page);
async function realDrag(x0, y0, dx, dy, { steps = 10, hold = false } = {}) {
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x0, y: y0 }] });
  for (let i = 1; i <= steps; i += 1) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x0 + (dx * i) / steps, y: y0 + (dy * i) / steps }] });
  }
  if (hold) return;
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.waitForTimeout(450);
}
const releaseDrag = async () => {
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.waitForTimeout(450);
};
const scrollY = () => page.evaluate(() => Math.round(window.scrollY));

await page.goto(BASE);
await page.waitForSelector('.seg-tabs');

// ================= 家の在庫 =================
step('在庫: 切り替えから開くと、数えていない商品も全部 0 で並ぶ（商品の並び順）');
await page.click('.seg-tabs a[href="#/stock"]');
await page.waitForSelector('.stock-row');
const rowTitles = () => page.locator('.stock-row .row-title').allInnerTexts();
const eggRow = '.stock-row:has([data-stock-inc="egg"])';
assert.deepEqual(await rowTitles(), ['牛乳', '卵', '鶏むね肉'], '最近の記録順（同じ日なら名前順）');
assert.match(await text(eggRow), /卵 .*0\s*個/);
assert.equal(await page.evaluate(() => !!document.querySelector('.appbar .seg-tabs a[aria-current="page"][href="#/stock"]')), true);

step('＋−で増減、数字をタップして直接入力');
await page.click('[data-stock-inc="egg"]');
await page.click('[data-stock-inc="egg"]');
await page.click('[data-stock-dec="egg"]');
await page.waitForFunction(() => JSON.parse(localStorage.getItem('ph.v1.products')).find((p) => p.id === 'egg').stock === 1);
page.once('dialog', (d) => d.accept('6'));
await page.click('[data-stock-set="egg"]');
await page.waitForFunction(() => JSON.parse(localStorage.getItem('ph.v1.products')).find((p) => p.id === 'egg').stock === 6);
assert.match(await text(eggRow), /卵 今日更新 .*6\s*個/);

step('並び順を「名前順」にすると在庫も同じ順');
const orderIs = (names) => page.waitForFunction((n) => [...document.querySelectorAll('.stock-row .row-title')].map((e) => e.innerText).join(',') === n, names.join(','));
await page.selectOption('[data-ref="sort"]', 'name');
await orderIs(['牛乳', '鶏むね肉', '卵']);
await page.selectOption('[data-ref="sort"]', 'recent');
await orderIs(['牛乳', '卵', '鶏むね肉']);

step('検索で絞り込む');
await page.fill('[data-ref="q"]', '鶏');
await page.waitForFunction(() => document.querySelectorAll('.stock-row').length === 1);
assert.equal(await page.evaluate(() => document.activeElement?.dataset.ref), 'q', '入力中は描き直しても入力欄のまま');
await page.fill('[data-ref="q"]', '');
await page.waitForFunction(() => document.querySelectorAll('.stock-row').length === 3);

step('商品ページ: 「これ以下で知らせる」→ 少ない印と、在庫タブの数');
await page.goto(`${BASE}#/products/egg`);
await page.waitForSelector('.stock-card');
assert.match(await text('.stock-card'), /家にある .*6\s*個/);
await page.selectOption('[data-ref="stockMin"]', '6');
await page.waitForSelector('.stock-card.is-low');
assert.match(await text('.stock-card'), /少ない/);
assert.equal((await productOf('egg')).stockMin, 6);

step('在庫の画面: 少ないものは上に知らせて、行も目立たせる → 買い物リストへ');
await page.goto(`${BASE}#/stock`);
await page.waitForSelector('.stock-row.is-low');
assert.match(await text('.seg-tabs'), /在庫\s*1/);
assert.match(await text('.notice'), /少なくなっているもの（1） 卵（あと6個）/);
await page.click('[data-stock-list="egg"]');
await page.waitForFunction(() => /リストに入っています/.test(document.querySelector('.stock-row.is-low').innerText));
assert.match(await text('.notice'), /✓ 買い物リストに入っています/);
await shot('stock');

step('「編集」で一覧に出さない商品を選ぶ（少ないの知らせも消える）→ 戻す');
await page.click('[data-act="edit"]');
await page.waitForSelector('[data-show="egg"]');
assert.equal(await page.locator('[data-show]').count(), 3);
await page.click('[data-show="chicken"]');
await page.waitForFunction(() => JSON.parse(localStorage.getItem('ph.v1.products')).find((p) => p.id === 'chicken').stockHidden === true);
assert.equal(await page.isChecked('[data-show="chicken"]'), false, '編集中は出さない商品も並ぶ');
await shot('stock-edit');
await page.click('[data-act="edit"]'); // 完了
await page.waitForSelector('.stock-row [data-stock-inc]');
assert.deepEqual(await rowTitles(), ['牛乳', '卵']);
assert.match(await text('.view'), /一覧に出していない商品が1品あります/);
await page.goto(`${BASE}#/products/chicken`);
await page.waitForSelector('[data-ref="stockShow"]');
assert.equal(await page.isChecked('[data-ref="stockShow"]'), false);
assert.equal(await page.locator('[data-stock-inc]').count(), 0, '出さない商品は数のボタンを出さない');
await page.click('[data-ref="stockShow"]');
await page.waitForSelector('[data-stock-inc="chicken"]');
assert.equal((await productOf('chicken')).stockHidden, false);

step('買い物リスト: 在庫が少ないのにリストにないものを知らせる');
await page.goto(`${BASE}#/products/milk`);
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

step('新しい商品を「買った」で記録しても在庫に入る');
await page.goto(`${BASE}#/record?store=aeon`);
await page.waitForSelector('[data-ref="productQuery"]');
await page.fill('[data-ref="productQuery"]', 'ヨーグルト');
await page.click('[data-act="new-product"]');
await page.fill('[data-ref="price"]', '198');
await page.fill('[data-ref="amount"]', '70');
await page.fill('[data-ref="pack"]', '4');
await page.click('label[for="f-bought"]');
await page.waitForSelector('[data-ref="addStock"]');
assert.match(await text('[data-ref="stockBox"]'), /家の在庫に \+4個 する（いま 0個）/);
await page.click('[data-act="save"]');
await page.waitForFunction(() => JSON.parse(localStorage.getItem('ph.v1.products')).find((p) => p.name === 'ヨーグルト')?.stock === 4);

step('商品一覧の行に 🏠（家にあるもの・少ないものだけ）');
await page.goto(BASE);
await page.waitForSelector('.view .list a.row');
assert.match(await text('.view .list a.row[href="#/products/egg"]'), /🏠 16個/);
assert.doesNotMatch(await text('.view .list a.row[href="#/products/chicken"]'), /🏠/, '0 のものには出さない');
assert.match(await text('.view .list a.row[href="#/products/milk"]'), /🏠 0個/, '0 でも少なければ出す');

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

step('本当のタッチ入力: 少しななめでも横になぞれば切り替わり、その間は縦にスクロールしない');
await page.evaluate(() => {
  // 縦にスクロールできるように商品を増やす
  const ps = JSON.parse(localStorage.getItem('ph.v1.products'));
  const t = new Date().toISOString();
  for (let i = 0; i < 25; i += 1) ps.push({ id: `x${i}`, name: `テスト商品${i}`, category: 'その他', unitType: 'count', countLabel: '個', compareAmount: 1, taxRate: 8, imageId: null, memo: '', createdAt: t, updatedAt: t });
  localStorage.setItem('ph.v1.products', JSON.stringify(ps));
});
await page.goto(`${BASE}#/stock`);
await page.reload();
await page.waitForSelector('.stock-row');
await page.evaluate(() => window.scrollTo(0, 400));
await realDrag(200, 450, 0, -260); // 縦 → スクロールする
assert.ok((await scrollY()) > 500, `縦になぞるとスクロール（${await scrollY()}）`);
assert.equal(await hash(), '#/stock');
// 少しななめの横（まだ離さない）。指が触れると慣性スクロールは止まるので、そこから測る
await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 200, y: 450 }] });
await page.waitForTimeout(150);
const y0 = await scrollY();
for (let i = 1; i <= 10; i += 1) {
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 200 - 8 * i, y: 450 + 5 * i }] });
}
await page.waitForTimeout(100);
assert.equal(await scrollY(), y0, '横になぞっている間は縦に動かない');
const mid = await page.evaluate(() => ({
  page: document.querySelector('.view > .page').style.transform,
  tabsLeft: Math.round(document.querySelector('.appbar .seg-tabs').getBoundingClientRect().left),
  tabsLeftBefore: Math.round((window.innerWidth - document.querySelector('.appbar .seg-tabs').offsetWidth) / 2),
}));
assert.match(mid.page, /translate3d\(-\d+/, '中身は指についてくる');
assert.ok(Math.abs(mid.tabsLeft - mid.tabsLeftBefore) <= 30, `上の切り替えは動かない（${JSON.stringify(mid)}）`);
await releaseDrag(); // 画面幅の 1/4 に届かず、ゆっくり → 戻る
assert.equal(await hash(), '#/stock');
assert.equal(await page.evaluate(() => document.querySelector('.view > .page').style.transform), '');
await realDrag(200, 450, -230, 60); // 大きく横へ → 切り替わる
await page.waitForFunction(() => location.hash === '#/stores');

step('本当のタッチ入力: 中身の短い画面でも、下の空いたところからスワイプできる');
await page.goto(`${BASE}#/calc`);
await page.waitForSelector('[data-k="price"]');
await realDrag(150, 760, 230, 0);
await page.waitForFunction(() => location.hash === '#/stores');
await realDrag(150, 760, 230, 0);
await page.waitForFunction(() => location.hash === '#/stock');

step('ボタンの上から横になぞっても、ボタンを押したことにならない');
const before = (await productOf('egg')).stock;
const inc = await page.evaluate(() => {
  const r = document.querySelector('[data-stock-inc="egg"]').getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
});
await realDrag(inc.x - 20, inc.y, -230, 0);
await page.waitForFunction(() => location.hash === '#/stores');
assert.equal((await productOf('egg')).stock, before);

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
