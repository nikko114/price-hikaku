// Phase 4（便利機能）の画面テスト（Playwright + Chromium）
// 使い方:
//   python3 -m http.server 8000 &
//   node tests/e2e-phase4.mjs
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import assert from 'node:assert/strict';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const BASE = process.env.BASE || 'http://127.0.0.1:8000/';
const SHOTS = process.env.SHOTS || join(tmpdir(), 'price-hikaku-shots-phase4');
const SCHEME = process.env.SCHEME || 'light';
mkdirSync(SHOTS, { recursive: true });

// ---- テスト用のデータ ----
const pad = (n) => String(n).padStart(2, '0');
const ago = (days) => {
  const d = new Date();
  d.setDate(d.getDate() - days);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
const now = new Date().toISOString();
const store = (id, name, chain, lat, lng) => ({ id, name, chain, priceInput: 'incl', memo: '', lat, lng, osmId: null, createdAt: now, updatedAt: now });
const product = (id, name, category, unitType, compareAmount, countLabel = null) => ({ id, name, category, unitType, countLabel, compareAmount, taxRate: 8, imageId: null, memo: '', favorite: false, createdAt: now, updatedAt: now });
let seq = 0;
const rec = (productId, storeId, daysAgo, price, amount, unit, extra = {}) => {
  seq += 1;
  return {
    id: `r${seq}`, productId, storeId, date: ago(daysAgo), price, taxIncluded: true, taxRate: 8, amount, unit, packCount: 1,
    isSale: false, note: '', createdAt: new Date(Date.now() - daysAgo * 86400000 + seq).toISOString(), updatedAt: now, ...extra,
  };
};
const AEON = { lat: 35.0, lng: 135.0 };
const DATA = {
  stores: [store('aeon', 'イオン 〇〇店', 'イオン', AEON.lat, AEON.lng), store('gyomu', '業務スーパー 〇〇店', '業務スーパー', 35.01, 135.0)],
  products: [
    product('chicken', '鶏むね肉', '肉', 'weight', 100),
    product('milk', '牛乳', '卵・乳製品', 'volume', 100),
    product('udon', '冷凍うどん', '冷凍食品', 'count', 1, '食'),
    product('egg', '卵', '卵・乳製品', 'count', 1, '個'),
  ],
  records: [
    rec('chicken', 'gyomu', 20, 1160, 2, 'kg'), // 58.0
    rec('chicken', 'aeon', 5, 219, 300, 'g'), // 73.0
    rec('milk', 'aeon', 10, 198, 1, 'L'), // 19.8
    rec('milk', 'gyomu', 12, 215, 1, 'L'), // 21.5
    rec('udon', 'gyomu', 3, 198, 5, '食'),
  ],
};

const browser = await chromium.launch();
const errors = [];

async function newPage({ geo = null } = {}) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'ja-JP', colorScheme: SCHEME,
    acceptDownloads: true,
    ...(geo ? { geolocation: { latitude: geo.lat, longitude: geo.lng, accuracy: 20 }, permissions: ['geolocation'] } : {}),
  });
  await context.addInitScript((data) => {
    if (localStorage.getItem('ph.v1.products')) return;
    localStorage.setItem('ph.v1.products', JSON.stringify(data.products));
    localStorage.setItem('ph.v1.stores', JSON.stringify(data.stores));
    localStorage.setItem('ph.v1.records', JSON.stringify(data.records));
  }, DATA);
  // 周辺のお店の検索はしない（このテストでは関係ない）
  await context.route((url) => /overpass|nominatim/.test(url.hostname), (route) => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: '[]' }));
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`console: ${m.text()}`);
  });
  return { context, page };
}

const step = (msg) => console.log(`• ${msg}`);
let shotNo = 0;

// ================= 1. 買い物リスト =================
let { context, page } = await newPage();
const text = async (sel) => (await page.locator(sel).first().innerText()).replace(/\s+/g, ' ');
const shot = async (name) => {
  shotNo += 1;
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(200);
  await page.screenshot({ path: join(SHOTS, `${String(shotNo).padStart(2, '0')}-${name}.png`), fullPage: true });
};
const listInStorage = () => page.evaluate(() => JSON.parse(localStorage.getItem('ph.v1.list') || '[]'));
const othersTitles = () => page.locator('.view [data-add-product] .row-title').allInnerTexts();

await page.goto(BASE);
await page.waitForSelector('.seg-tabs');

step('買い物リスト: 上のバーの切り替えから開く。何も入っていなくても全部の商品が並ぶ');
await page.click('.seg-tabs a[href="#/list"]');
await page.waitForSelector('[data-ref="q"]');
assert.equal(await page.getAttribute('.seg-tabs a[href="#/list"]', 'aria-current'), 'page');
assert.equal(await page.evaluate(() => !!document.querySelector('.appbar .seg-tabs') && !document.querySelector('.page .seg-tabs')), true, '切り替えは上のバーの中');
assert.match(await text('.view'), /買うものはまだありません/);
assert.match(await text('.view'), /ほかの商品（4）/);
assert.deepEqual((await othersTitles()).sort(), ['冷凍うどん', '卵', '牛乳', '鶏むね肉'].sort());

step('＋で買うものに入る（上に出る）。ほかの商品からは消える');
await page.click('[data-add-product="chicken"]');
await page.waitForSelector('[data-toggle]');
assert.match(await text('.view'), /ほかの商品（3）/);
assert.ok(!(await othersTitles()).includes('鶏むね肉'));
assert.equal((await listInStorage())[0].qty, 1);

step('買う数を ＋−で変える（1 のときの − は外す）');
await page.click('[aria-label="鶏むね肉を1つ増やす"]');
await page.click('[aria-label="鶏むね肉を1つ増やす"]');
await page.click('[aria-label="鶏むね肉を1つ減らす"]');
await page.waitForFunction(() => JSON.parse(localStorage.getItem('ph.v1.list'))[0].qty === 2);
assert.match(await text('.list-item'), /鶏むね肉 .* 2/);

step('検索欄: 入れると絞り込み。Enter でぴったりの商品・メモを入れて、続けて入力できる');
await page.fill('[data-ref="q"]', '牛');
await page.waitForFunction(() => /ほかの商品（1）/.test(document.querySelector('.view').innerText));
assert.deepEqual(await othersTitles(), ['牛乳']);
assert.equal(await page.locator('.list-item').count(), 0, '買うものも絞り込む（鶏むね肉は出ない）');
await page.fill('[data-ref="q"]', '牛乳');
await page.press('[data-ref="q"]', 'Enter'); // ぴったりの名前なら Enter で入る
await page.waitForFunction(() => JSON.parse(localStorage.getItem('ph.v1.list')).some((x) => x.productId === 'milk'));
assert.equal(await page.inputValue('[data-ref="q"]'), '');
assert.equal(await page.evaluate(() => document.activeElement?.dataset.ref), 'q', '入力欄に戻る');
await page.fill('[data-ref="q"]', 'ティッシュ');
await page.waitForSelector('[data-act="add-memo"]');
await page.press('[data-ref="q"]', 'Enter'); // 商品にないものはメモとして
await page.waitForFunction(() => document.querySelectorAll('[data-toggle]').length === 3);
assert.match(await text('.seg-tabs'), /リスト\s*3/);

step('商品ページの「買い物リストに入れる」');
await page.goto(`${BASE}#/products/egg`);
await page.click('[data-act="list-add"]');
await page.waitForSelector('[data-act="list-remove"]');
await page.click('.toast button'); // 「リストを見る」
await page.waitForSelector('.list-item');

step('最安のお店ごとに分かれる');
const sections = await page.locator('.view .section .section-title').allInnerTexts();
assert.ok(sections.includes('業務スーパー 〇〇店 で買う（1）'), sections.join(' / '));
assert.ok(sections.includes('イオン 〇〇店 で買う（1）'), sections.join(' / '));
assert.ok(sections.includes('お店がまだ決まらないもの（2）'), sections.join(' / '));
assert.ok(sections.includes('ほかの商品（1）'), sections.join(' / '));
const gyomuSection = page.locator('.view .section', { hasText: '業務スーパー 〇〇店 で買う' });
assert.match((await gyomuSection.innerText()).replace(/\s+/g, ' '), /鶏むね肉 ¥58\.0\/100g ・ 2kg ¥1,160/);
const noneSection = page.locator('.view .section', { hasText: 'お店がまだ決まらないもの' });
assert.match((await noneSection.innerText()).replace(/\s+/g, ' '), /ティッシュ メモ/);
assert.match((await noneSection.innerText()).replace(/\s+/g, ' '), /卵 まだ値段の記録がありません/);
await shot('list');

step('買ったらチェック → 「買ったもの」へ（買う数も出る）。数が減る');
await page.click('[aria-label="鶏むね肉を買った"]');
await page.waitForSelector('.list-item.is-done');
assert.match(await text('.seg-tabs'), /リスト\s*3/);
assert.match(await text('.view'), /✓ 買ったもの（1）/);
assert.match(await text('.list-item.is-done'), /鶏むね肉 ×2/);
assert.match(await page.getAttribute('.list-item.is-done a.link-btn', 'href'), /bought=1&count=2/);
await shot('list-checked');

step('買う数が 1 のときの − で外す → 元に戻す');
await page.click('[aria-label="ティッシュをリストから外す"]');
await page.waitForFunction(() => !/ティッシュ/.test(document.querySelector('.view').innerText));
await page.click('.toast button');
await page.waitForFunction(() => /ティッシュ/.test(document.querySelector('.view').innerText));

step('並び順はリスト・在庫・商品で共通（設定に保存）');
await page.selectOption('[data-ref="sort"]', 'name');
await page.waitForFunction(() => JSON.parse(localStorage.getItem('ph.v1.settings')).productSort === 'name');
await page.click('.seg-tabs a[href="#/stock"]');
await page.waitForSelector('.stock-row');
assert.equal(await page.inputValue('[data-ref="sort"]'), 'name');
await page.click('.seg-tabs a[href="#/"]');
await page.waitForSelector('.view .list a.row');
assert.equal(await page.inputValue('[data-ref="sort"]'), 'name');
await page.selectOption('[data-ref="sort"]', 'recent');
await page.click('.seg-tabs a[href="#/list"]');
await page.waitForSelector('.list-item');

step('買ったものを消す → ほかの商品に戻る');
await page.click('[data-act="clear-done"]');
await page.waitForFunction(() => !/買ったもの（/.test(document.querySelector('.view').innerText));
let list = await listInStorage();
assert.equal(list.length, 3);
assert.ok(!list.some((x) => x.productId === 'chicken'));
assert.ok((await othersTitles()).includes('鶏むね肉'));

step('商品ページ: リストに入っていれば「外す」');
await page.goto(`${BASE}#/products/milk`);
await page.waitForSelector('[data-act="list-remove"]');
await page.click('[data-act="list-remove"]');
await page.waitForSelector('[data-act="list-add"]');
list = await listInStorage();
assert.ok(!list.some((x) => x.productId === 'milk'));

step('商品を消すとリストからも消え、元に戻すとリストにも戻る');
await page.goto(`${BASE}#/products/egg/edit`);
await page.click('[data-act="delete"]');
await page.click('dialog .dialog-btn.is-danger');
await page.waitForFunction(() => !JSON.parse(localStorage.getItem('ph.v1.list')).some((x) => x.productId === 'egg'));
await page.click('.toast button');
await page.waitForFunction(() => JSON.parse(localStorage.getItem('ph.v1.list')).some((x) => x.productId === 'egg'));

step('バックアップに買い物リストも入る');
await page.click('#tabbar [data-tab="settings"]');
await page.click('[data-act="prepare"]');
await page.waitForSelector('[data-act="download"]');
const [download] = await Promise.all([page.waitForEvent('download'), page.click('[data-act="download"]')]);
const backupPath = join(SHOTS, 'backup.json');
await download.saveAs(backupPath);
const backup = JSON.parse(readFileSync(backupPath, 'utf8'));
assert.equal(backup.data.list.length, 2);
await context.close();

step('いまイオンにいるなら、イオンで買うものが先頭。ほかのお店が最安のものは「ここだと」も出す');
({ context, page } = await newPage({ geo: AEON }));
await page.goto(BASE);
await page.evaluate(() => {
  const t = new Date().toISOString();
  localStorage.setItem('ph.v1.list', JSON.stringify([
    { id: 'l1', productId: 'chicken', name: '', checked: false, checkedAt: null, createdAt: t, updatedAt: t },
    { id: 'l2', productId: 'udon', name: '', checked: false, checkedAt: null, createdAt: t, updatedAt: t },
    { id: 'l3', productId: 'milk', name: '', checked: false, checkedAt: null, createdAt: t, updatedAt: t },
  ]));
});
await page.goto(`${BASE}#/list`);
await page.reload();
await page.waitForSelector('.badge', { hasText: '📍 いまここ' });
const firstTitle = await page.locator('.view .section .section-title').first().innerText();
assert.equal(firstTitle, 'イオン 〇〇店 で買う（1）');
const gyomu2 = (await page.locator('.view .section', { hasText: '業務スーパー 〇〇店 で買う' }).innerText()).replace(/\s+/g, ' ');
assert.match(gyomu2, /📍 ここ（イオン 〇〇店）だと ¥73\.0（\+¥15\.0）/);
assert.doesNotMatch(await page.locator('.list-item', { hasText: '冷凍うどん' }).innerText(), /ここ（/, 'イオンの記録がないものには出さない');
assert.ok(gyomu2.indexOf('冷凍うどん') < gyomu2.indexOf('鶏むね肉'), 'まとまりの中も商品の並び順（最近の記録順）');
assert.equal(await page.locator('[aria-label="冷凍うどんをリストから外す"]').count(), 1, '昔の項目（数なし）は 1 として出す');
await shot('list-here');
await context.close();

// ================= 2. 節約メーター =================
({ context, page } = await newPage());
const text2 = async (sel) => (await page.locator(sel).first().innerText()).replace(/\s+/g, ' ');
await page.goto(BASE);
await page.waitForSelector('.seg-tabs');
step('節約メーター: 「買った」記録がなければホームにカードは出ない');
assert.equal(await page.locator('.stat-tile').count(), 0);

step('記録で「買った」をオン → 判定に「浮きます」。数を増やすとその分');
await page.click('#tabbar [data-tab="record"]');
await page.fill('[data-ref="productQuery"]', '鶏');
await page.click('[data-pick-product="chicken"]');
await page.click('[data-act="change-store"]').catch(() => {});
await page.click('[data-pick-store="gyomu"]');
await page.fill('[data-ref="price"]', '1160');
await page.fill('[data-ref="amount"]', '2');
await page.selectOption('[data-ref="unit"]', 'kg');
assert.equal(await page.isHidden('[data-ref="boughtCountBox"]'), true);
await page.click('label[for="f-bought"]');
await page.waitForSelector('.verdict-saving');
assert.match(await text2('.verdict-saving'), /💰 ほかのお店の平均より ¥300 浮きます/); // イオン 73.0 と比べて (73−58)÷100×2000
await page.click('[data-act="count-inc"]');
assert.match(await text2('.verdict-saving'), /¥600 浮きます（2つ分）/);
await shot('record-bought');
await page.click('form [type="submit"]');
await page.waitForSelector('.stat-tile');

step('ホームのカード: 今月 ¥600 浮いた（缶コーヒー換算）');
assert.match(await text2('.stat-tile'), /今月の節約 ¥600 浮いた 缶コーヒー 約4\.6本分/);
assert.match(await text2('.stat-tile'), /これまで ¥600（1回）/);

step('高いお店で買うとマイナス');
await page.click('#tabbar [data-tab="record"]');
await page.fill('[data-ref="productQuery"]', '鶏');
await page.click('[data-pick-product="chicken"]');
await page.click('[data-act="change-store"]');
await page.click('[data-pick-store="aeon"]');
await page.fill('[data-ref="price"]', '219');
await page.fill('[data-ref="amount"]', '300');
await page.selectOption('[data-ref="unit"]', 'g');
await page.click('label[for="f-bought"]');
await page.waitForSelector('.verdict-saving');
assert.match(await text2('.verdict-saving'), /💸 ほかのお店の平均より ¥45 高く買っています/); // 業務スーパー 58.0 と比べて
await page.click('form [type="submit"]');
await page.waitForFunction(() => /¥555 浮いた/.test(document.querySelector('.stat-tile')?.innerText || ''));

step('節約メーターの画面');
await page.click('.stat-tile');
await page.waitForSelector('.hero-value');
assert.equal((await page.locator('.hero-value').innerText()).trim(), '¥555');
assert.match(await text2('.hero-card'), /カツ丼 約0\.7杯 ・ ☕ 缶コーヒー 約4\.3本/);
const items = await page.locator('.view .record-row').allInnerTexts();
assert.equal(items.length, 2);
assert.match(items.join('|').replace(/\s+/g, ' '), /鶏むね肉 業務スーパー 〇〇店 ・ 2kg ¥1,160 ×2 ほかの1店の平均 100gあたり ¥73\.0 \+¥600/);
assert.match(items.join('|').replace(/\s+/g, ' '), /イオン 〇〇店 ・ 300g ¥219 ほかの1店の平均 100gあたり ¥58\.0 −¥45/);
assert.equal(await page.locator('.hbar-row').count(), 1, '月ごと（今月だけ）');
await shot('savings');

step('商品ページの記録に「買った」の印');
await page.goto(`${BASE}#/products/chicken`);
await page.waitForSelector('.record-row');
assert.match(await text2('.view'), /🛒 買った×2/);

step('買い物リストの「記録」からは「買った」がオンで、買う数も入って開く');
await page.evaluate(() => {
  const t = new Date().toISOString();
  localStorage.setItem('ph.v1.list', JSON.stringify([{ id: 'l1', productId: 'milk', name: '', qty: 3, checked: true, checkedAt: t, createdAt: t, updatedAt: t }]));
});
await page.goto(`${BASE}#/list`);
await page.reload();
await page.click('.list-item.is-done a.link-btn');
await page.waitForSelector('[data-ref="bought"]');
assert.equal(await page.isChecked('[data-ref="bought"]'), true);
assert.equal(await page.isVisible('[data-ref="boughtCountBox"]'), true);
assert.equal(await page.inputValue('[data-ref="boughtCount"]'), '3');
await context.close();

// ================= 3. 重複したお店の統合 =================
({ context, page } = await newPage());
const text3 = async (sel) => (await page.locator(sel).first().innerText()).replace(/\s+/g, ' ');
const stores3 = () => page.evaluate(() => JSON.parse(localStorage.getItem('ph.v1.stores')));
const records3 = () => page.evaluate(() => JSON.parse(localStorage.getItem('ph.v1.records')));
await page.goto(BASE);
await page.evaluate(() => {
  const ss = JSON.parse(localStorage.getItem('ph.v1.stores'));
  const rs = JSON.parse(localStorage.getItem('ph.v1.records'));
  ss.push({ ...ss[0], id: 'aeon2', name: 'イオン〇〇店', lat: null, lng: null, memo: '入口が2つ' });
  rs.push({ ...rs[1], id: 'dup1', storeId: 'aeon2', price: 222 });
  localStorage.setItem('ph.v1.stores', JSON.stringify(ss));
  localStorage.setItem('ph.v1.records', JSON.stringify(rs));
});
await page.reload();
step('お店一覧: 同じ名前のお店が2つあれば「まとめる」を提案');
await page.click('#tabbar [data-tab="stores"]');
await page.waitForSelector('.notice');
assert.match(await text3('.notice'), /「イオン〇〇店」と「イオン 〇〇店」/);
await page.click('.notice a.btn');
await page.waitForSelector('[data-ref="mergeTarget"]');
assert.equal(await page.inputValue('[data-ref="mergeTarget"]'), 'aeon', '記録の多いほうが最初から選ばれている');
await shot('store-merge');

step('まとめる → 記録が移り、片方は消える → 元に戻せる');
await page.click('[data-act="merge"]');
await page.click('dialog .dialog-btn.is-primary');
await page.waitForFunction(() => location.hash === '#/stores/aeon');
assert.equal((await stores3()).length, 2);
assert.equal((await records3()).filter((r) => r.storeId === 'aeon').length, 3); // もとの2件＋移ってきた1件
assert.match(await text3('.view'), /入口が2つ/, 'メモも引き継ぐ');
await page.click('.toast button');
await page.waitForFunction(() => JSON.parse(localStorage.getItem('ph.v1.stores')).length === 3);
assert.equal((await records3()).find((r) => r.id === 'dup1').storeId, 'aeon2');
await context.close();

// ================= 4. カテゴリ編集 =================
({ context, page } = await newPage());
const text4 = async (sel) => (await page.locator(sel).first().innerText()).replace(/\s+/g, ' ');
const products4 = () => page.evaluate(() => JSON.parse(localStorage.getItem('ph.v1.products')));
await page.goto(`${BASE}#/settings`);
await page.waitForSelector('a[href="#/settings/categories"]');
step('設定 → カテゴリと税率');
await page.click('a[href="#/settings/categories"]');
await page.waitForSelector('.cat-row');
assert.equal(await page.locator('.cat-row').count(), 12);

step('名前と絵文字を変える（商品もいっしょに変わる）');
await page.click('[data-edit="肉"]');
await page.fill('[data-ref="name"]', 'お肉');
await page.fill('[data-ref="emoji"]', '🥩');
await page.click('[data-act="save"]');
await page.waitForSelector('[data-edit="お肉"]');
assert.equal((await products4()).find((p) => p.id === 'chicken').category, 'お肉');
assert.match(await text4('[data-edit="お肉"]'), /お肉 1品/);

step('追加（税率10%）→ 商品フォームのカテゴリにも出る');
await page.click('[data-act="add"]');
await page.fill('[data-ref="name"]', 'ペット用品');
await page.click('[data-seg="tax"] [data-value="10"]');
await page.click('[data-act="save"]');
await page.waitForSelector('[data-edit="ペット用品"]');
assert.match(await text4('[data-edit="ペット用品"]'), /税10%/);
await shot('categories');
await page.goto(`${BASE}#/products/new`);
await page.waitForSelector('[data-cat="ペット用品"]');
await page.click('[data-cat="ペット用品"]');
assert.equal(await page.getAttribute('[data-seg="tax"] [data-value="10"]', 'aria-pressed'), 'true', '税率もカテゴリの値に');

step('同じ名前は追加できない');
await page.goto(`${BASE}#/settings/categories`);
await page.waitForSelector('[data-act="add"]');
await page.click('[data-act="add"]');
await page.fill('[data-ref="name"]', '魚');
await page.click('[data-act="save"]');
await page.waitForSelector('.toast');
assert.match(await text4('.toast'), /「魚」はもうあります/);
await page.click('[data-act="cancel"]');

step('削除 → 商品は「カテゴリなし」→ 元に戻す');
await page.click('[data-edit="冷凍食品"]');
await page.click('[data-act="delete"]');
await page.click('dialog .dialog-btn.is-danger');
await page.waitForFunction(() => /「冷凍食品」を削除しました/.test(document.querySelector('.toast')?.innerText || ''));
assert.equal(await page.locator('[data-edit="冷凍食品"]').count(), 0);
assert.equal((await products4()).find((p) => p.id === 'udon').category, '');
await page.click('.toast button');
await page.waitForSelector('[data-edit="冷凍食品"]');
assert.equal((await products4()).find((p) => p.id === 'udon').category, '冷凍食品');
await context.close();

await browser.close();
if (errors.length) {
  console.error('エラーが出ました:\n' + errors.join('\n'));
  process.exit(1);
}
console.log(`\nOK（スクリーンショット: ${SHOTS}）`);
