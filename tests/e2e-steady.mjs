// 「数を変えるたびに画面全体が揺れない」ことの画面テスト（Playwright + Chromium）
// ・画面を開いたときだけ、ふわっと出る（描き直しでは動かない）
// ・押した行は、上に知らせが出たり行が移ったりしても、同じ高さのまま
// ・写真は描き直しても、すぐに出る（絵文字 → 写真とちらつかない）
// 使い方:
//   python3 -m http.server 8000 &
//   node tests/e2e-steady.mjs
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import assert from 'node:assert/strict';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const BASE = process.env.BASE || 'http://127.0.0.1:8000/';
const SHOTS = process.env.SHOTS || join(tmpdir(), 'price-hikaku-shots-steady');
mkdirSync(SHOTS, { recursive: true });

const now = new Date().toISOString();
// 名前順で並べる。スクロールできるように18品
const NAMES = ['あんパン', 'いちご', 'うどん', 'えのき', 'おから', 'かまぼこ', 'きゅうり', 'くるみ', 'けずり節', 'こんにゃく', 'さつまいも', 'しめじ', 'すいか', 'せんべい', 'そば', 'たまねぎ', 'ちくわ', 'つくだ煮'];
const products = NAMES.map((name, i) => ({
  id: `p${i}`, name, category: '', unitType: 'count', countLabel: '個', compareAmount: 1, taxRate: 8, imageId: null, memo: '',
  createdAt: now, updatedAt: now,
  // ちくわ（p16）は 2個・1個以下で知らせる → − を押すと「少なくなっているもの」が上に出る
  ...(i === 16 ? { stock: 2, stockMin: 1 } : {}),
}));

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'ja-JP' });
await context.addInitScript((data) => {
  if (localStorage.getItem('ph.v1.products')) return;
  localStorage.setItem('ph.v1.products', JSON.stringify(data.products));
  localStorage.setItem('ph.v1.settings', JSON.stringify({ productSort: 'name' }));
}, { products });
const page = await context.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
page.on('console', (m) => {
  if (m.type() === 'error') errors.push(`console: ${m.text()}`);
});
const step = (msg) => console.log(`• ${msg}`);
const top = (sel) => page.evaluate((s) => Math.round(document.querySelector(s).getBoundingClientRect().top), sel);
// いま中身が動いているか（入ってくるアニメーション・入る印）
const moving = () => page.evaluate(() => {
  const view = document.querySelector('#view > .view');
  const pageEl = view?.querySelector(':scope > .page');
  return {
    entering: !!view && /is-entering|slide-from/.test(view.className),
    animations: pageEl ? pageEl.getAnimations().length : -1,
  };
});
// 描き直したときに入ってくる要素を見張る（入った瞬間に写真の src があるか・どの画面か）
const watchInserts = () => page.evaluate(() => {
  window.__inserts = [];
  window.__mo?.disconnect();
  window.__mo = new MutationObserver((list) => {
    for (const m of list) {
      for (const n of m.addedNodes) {
        if (!(n instanceof Element)) continue;
        for (const img of n.querySelectorAll('img[data-img]')) window.__inserts.push(img.getAttribute('src') || '');
      }
    }
  });
  window.__mo.observe(document.getElementById('view'), { childList: true, subtree: true });
});
const shot = async (name) => page.screenshot({ path: join(SHOTS, `${name}.png`) });

await page.goto(BASE);
await page.waitForSelector('.view');

step('画面を開いたときだけ、ふわっと出る（少したつと印は消える）');
await page.click('.seg-tabs a[href="#/stock"]');
await page.waitForSelector('.stock-row');
assert.equal((await moving()).entering, true, '開いた直後は入ってくるところ');
await page.waitForTimeout(500);
assert.deepEqual(await moving(), { entering: false, animations: 0 });

step('在庫: ＋−を押しても画面は動かない（アニメーションなし・行の高さもそのまま）');
await page.evaluate(() => window.scrollTo(0, 400));
await page.waitForTimeout(100);
const row = '.stock-row[data-key="stock:p8"]';
const before = await top(row);
await page.click('[data-stock-inc="p8"]');
await page.waitForFunction(() => /1\s*個/.test(document.querySelector('.stock-row[data-key="stock:p8"] .stock-count').innerText));
assert.deepEqual(await moving(), { entering: false, animations: 0 }, '描き直しでは入ってくるアニメーションをしない');
assert.equal(await top(row), before, '押した行は同じ高さ');
assert.equal(await page.evaluate(() => Math.round(window.scrollY)), 400);

step('在庫: いちばん上にいても、「少なくなっているもの」が出て押した行がずれない');
await page.evaluate(() => window.scrollTo(0, 0));
await page.waitForTimeout(100);
const chikuwa = '.stock-row[data-key="stock:p16"]';
await page.locator(chikuwa).scrollIntoViewIfNeeded();
const y0 = await page.evaluate(() => Math.round(window.scrollY));
const chikuwaTop = await top(chikuwa);
assert.equal(await page.locator('.notice.is-warn').count(), 0);
await page.click('[data-stock-dec="p16"]');
await page.waitForSelector('.notice.is-warn');
await page.waitForSelector(`${chikuwa}.is-low`);
assert.equal(await top(chikuwa), chikuwaTop, '上に知らせが出たぶん、スクロールして押した行をそのままに');
assert.ok((await page.evaluate(() => window.scrollY)) > y0, '知らせの高さだけ下にスクロールしている');
await shot('stock-after-low');

step('買い物リスト: ほかの商品の ＋ で「買うもの」に入っても、見ている行は動かない');
await page.click('.seg-tabs a[href="#/list"]');
await page.waitForSelector('[data-add-product]');
await page.waitForTimeout(450);
await page.evaluate(() => window.scrollTo(0, 500));
await page.waitForTimeout(100);
// 画面の中ほどの行を押す。押した行の次の行の高さが変わらない
const target = await page.evaluate(() => {
  const rows = [...document.querySelectorAll('li[data-key^="other:"]')];
  const mid = rows.find((r) => r.getBoundingClientRect().top > 400);
  const next = mid.nextElementSibling;
  return { add: mid.querySelector('[data-add-product]').dataset.addProduct, next: next.dataset.key };
});
const nextSel = `li[data-key="${target.next}"]`;
const nextTop = await top(nextSel);
await page.click(`[data-add-product="${target.add}"]`);
await page.waitForSelector(`[data-qty-inc]`);
assert.equal(await page.locator(`li[data-key="other:${target.add}"]`).count(), 0, '押した商品は「ほかの商品」から消える');
assert.deepEqual(await moving(), { entering: false, animations: 0 });
const nextAfter = await top(nextSel);
assert.ok(Math.abs(nextAfter - nextTop) <= 64 + 1, `見ている行は（押した行のぶん以上は）動かない: ${nextTop} → ${nextAfter}`);
assert.ok(nextAfter <= nextTop, '下の行が詰まるだけ（押した行が上に移っても、画面全体は下にずれない）');

step('買い物リスト: 買う数の ＋− では、行の高さもスクロールも変わらない');
await page.evaluate(() => window.scrollTo(0, 0));
await page.waitForTimeout(100);
const item = 'li[data-key$=":todo"]';
const itemTop = await top(item);
await page.click(`${item} [data-qty-inc]`);
await page.waitForFunction(() => document.querySelector('li[data-key$=":todo"] .qty-count').innerText.trim() === '2');
assert.equal(await top(item), itemTop);
assert.deepEqual(await moving(), { entering: false, animations: 0 });

step('設定: スイッチを切り替えても画面は動かない');
await page.click('#tabbar [data-tab="settings"]');
await page.waitForSelector('label[for="st-osm"]');
await page.waitForTimeout(450);
await page.locator('label[for="st-osm"]').scrollIntoViewIfNeeded();
const swTop = await top('#st-osm');
await page.click('label[for="st-osm"]');
await page.waitForFunction(() => JSON.parse(localStorage.getItem('ph.v1.settings')).onlineStoreSearch === false);
assert.equal(await top('#st-osm'), swTop);
assert.deepEqual(await moving(), { entering: false, animations: 0 });
await page.click('label[for="st-osm"]'); // 元に戻す
await page.waitForFunction(() => JSON.parse(localStorage.getItem('ph.v1.settings')).onlineStoreSearch === true);

step('写真: 描き直しても、写真はすぐに入っている（ちらつかない）');
await page.goto(`${BASE}#/products/p0`);
await page.click('a[href$="/edit"]');
await page.setInputFiles('[data-ref="photo"]', join(process.cwd(), 'icons/icon-512.png'));
await page.waitForSelector('.photo-field .thumb img[src^="blob:"]');
await page.click('[data-act="save"]');
await page.waitForSelector('.thumb.is-hero img[src^="blob:"]');
await page.goto(`${BASE}#/list`);
await page.waitForSelector('li[data-key="other:p0"] img[src^="blob:"]'); // 1回目は読み込んでから入る
await watchInserts();
await page.click('[data-add-product="p0"]'); // 描き直し
await page.waitForSelector('li[data-key^="item:"] img[data-img]');
const inserted = await page.evaluate(() => window.__inserts);
assert.ok(inserted.length >= 1, '写真のある行が描き直された');
assert.ok(inserted.every((src) => src.startsWith('blob:')), `入った瞬間から写真の src がある: ${JSON.stringify(inserted)}`);
await shot('list-photo');

await browser.close();
if (errors.length) {
  console.error('エラーが出ました:\n' + errors.join('\n'));
  process.exit(1);
}
console.log(`\nOK（スクリーンショット: ${SHOTS}）`);
