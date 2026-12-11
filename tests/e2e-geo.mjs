// 位置情報まわりの画面テスト（Playwright + Chromium）
// 現在地は Playwright の geolocation で固定し、地図データの検索（Photon・Nominatim・Overpass API）は
// テスト用の応答（実データと同じ形。店名は架空）に差し替える。
// 使い方:
//   python3 -m http.server 8000 &
//   node tests/e2e-geo.mjs
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import assert from 'node:assert/strict';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const BASE = process.env.BASE || 'http://127.0.0.1:8000/';
const SHOTS = process.env.SHOTS || join(tmpdir(), 'price-hikaku-shots-geo');
mkdirSync(SHOTS, { recursive: true });

const HERE = { latitude: 35.0, longitude: 135.0, accuracy: 20 };

// Photon（近い順の検索）の応答。支店名はない（町名は locality）
const feature = (type, id, lat, lon, shop, name) => ({
  type: 'Feature',
  geometry: { type: 'Point', coordinates: [lon, lat] },
  properties: { osm_type: type, osm_id: id, osm_key: 'shop', osm_value: shop, type: 'house', name, locality: 'テスト町', countrycode: 'JP' },
});
const PHOTON_MAIN = [
  feature('W', 1001, 35.0004, 135.0, 'supermarket', 'イオン'),
  feature('N', 1005, 35.0012, 135.0, 'chemist', 'テストドラッグ'),
  feature('N', 1003, 35.003, 135.0, 'supermarket', '業務スーパー'),
];
const PHOTON_SMALL = [
  feature('N', 1007, 35.00027, 135.0, 'convenience', 'ローソン'), // イオンより近いが、コンビニなので後ろ
  feature('N', 1002, 35.0001, 135.0006, 'convenience', 'セブン-イレブン'),
];
// Nominatim の lookup の応答（ローソンは入っていない → Photon の名前と町名のまま）
const nomi = (osmType, osmId, lat, lon, type, name, branch, brandJa) => ({
  osm_type: osmType, osm_id: osmId, lat: String(lat), lon: String(lon), category: 'shop', type, name,
  extratags: { branch, ...(brandJa ? { 'brand:ja': brandJa } : {}) }, namedetails: { name, 'name:ja': name },
});
const LOOKUP = [
  nomi('way', 1001, 35.0004, 135.0, 'supermarket', 'イオン', 'テスト店', 'イオン'),
  nomi('node', 1002, 35.0001, 135.0006, 'convenience', 'セブン-イレブン', 'テスト一丁目店', 'セブン-イレブン'),
  nomi('node', 1003, 35.003, 135.0, 'supermarket', '業務スーパー', 'テスト店', '業務スーパー'),
  nomi('node', 1005, 35.0012, 135.0, 'chemist', 'テストドラッグ', '駅前店', 'テストドラッグ'),
];
// 予備（Photon につながらないとき）: Overpass と Nominatim の種類ごとの検索
const OVERPASS_FIXTURE = {
  version: 0.6,
  elements: [
    { type: 'way', id: 1001, center: { lat: 35.0004, lon: 135.0 }, tags: { shop: 'supermarket', name: 'イオン', 'name:ja': 'イオン', branch: 'テスト店', brand: 'AEON', 'brand:ja': 'イオン' } },
    { type: 'node', id: 1002, lat: 35.0001, lon: 135.0006, tags: { shop: 'convenience', name: 'セブン-イレブン', branch: 'テスト一丁目店', brand: '7-ELEVEN', 'brand:ja': 'セブン-イレブン' } },
    { type: 'node', id: 1003, lat: 35.003, lon: 135.0, tags: { shop: 'supermarket', name: '業務スーパー', branch: 'テスト店', 'brand:ja': '業務スーパー' } },
    { type: 'node', id: 1004, lat: 35.0002, lon: 135.0, tags: { shop: 'convenience' } },
  ],
};
const NOMINATIM_FIXTURE = {
  supermarket: [LOOKUP[0], LOOKUP[2]],
  'convenience store': [LOOKUP[1]],
  chemist: [LOOKUP[3]],
};

const browser = await chromium.launch();
const errors = [];
const calls = { photon: 0, lookup: 0, search: 0, overpass: 0 }; // 結果を返した問い合わせの数
const hostCalls = {}; // Overpass のサーバーごとの問い合わせ数
const down = { photon: false, lookup: false, nominatim: false, overpass: false }; // true のあいだ 503
let busyHosts = new Set(); // ここに入れた Overpass のサーバーは、1回だけ「混んでいる（429）」と返す

async function newPage({ grant, geolocation = HERE }) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    locale: 'ja-JP',
    geolocation,
    permissions: grant ? ['geolocation'] : [],
  });
  const cors = { 'Access-Control-Allow-Origin': '*' };
  const json = (route, body) => route.fulfill({ status: 200, contentType: 'application/json', headers: cors, body: JSON.stringify(body) });
  const unavailable = (route) => route.fulfill({ status: 503, contentType: 'text/plain', headers: cors, body: 'Service Unavailable' });

  await context.route('https://photon.komoot.io/**', async (route) => {
    if (down.photon) return unavailable(route);
    const url = new URL(route.request().url());
    assert.equal(url.pathname, '/reverse');
    assert.equal(url.searchParams.get('lat'), '35.000000');
    assert.equal(url.searchParams.get('lon'), '135.000000');
    assert.equal(url.searchParams.get('lang'), 'default');
    const tags = url.searchParams.getAll('osm_tag');
    calls.photon += 1;
    if (tags.includes('shop:supermarket')) {
      assert.equal(url.searchParams.get('radius'), '3');
      return json(route, { type: 'FeatureCollection', features: PHOTON_MAIN });
    }
    assert.ok(tags.includes('shop:convenience'));
    assert.equal(url.searchParams.get('radius'), '1');
    return json(route, { type: 'FeatureCollection', features: PHOTON_SMALL });
  });
  await context.route('https://nominatim.openstreetmap.org/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/lookup') {
      if (down.lookup || down.nominatim) return unavailable(route);
      calls.lookup += 1;
      const ids = url.searchParams.get('osm_ids').split(',');
      return json(route, LOOKUP.filter((x) => ids.includes(`${x.osm_type[0].toUpperCase()}${x.osm_id}`)));
    }
    if (down.nominatim) return unavailable(route);
    calls.search += 1;
    assert.equal(url.searchParams.get('bounded'), '1');
    assert.equal(url.searchParams.get('format'), 'jsonv2');
    const [west, north, east, south] = url.searchParams.get('viewbox').split(',').map(Number);
    assert.ok(west < 135 && east > 135 && south < 35 && north > 35, 'viewbox は現在地を囲む');
    return json(route, NOMINATIM_FIXTURE[url.searchParams.get('q')] || []);
  });
  const OVERPASS_HOSTS = /^(overpass\.private\.coffee|overpass-api\.de|maps\.mail\.ru)$/;
  await context.route((url) => OVERPASS_HOSTS.test(url.hostname), async (route) => {
    const host = new URL(route.request().url()).hostname;
    hostCalls[host] = (hostCalls[host] || 0) + 1;
    if (down.overpass) return unavailable(route);
    if (busyHosts.has(host)) {
      busyHosts.delete(host);
      return route.fulfill({ status: 429, contentType: 'text/plain', headers: cors, body: 'Too Many Requests' });
    }
    calls.overpass += 1;
    assert.match(decodeURIComponent(route.request().postData() || ''), /around:1000,35\.000000,135\.000000/);
    return json(route, OVERPASS_FIXTURE);
  });
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`console: ${m.text()}`);
  });
  return { context, page };
}

const step = (msg) => console.log(`• ${msg}`);
let shotNo = 0;

// ---------------- 位置情報を許可している場合 ----------------
const { context, page } = await newPage({ grant: true });
const text = async (sel) => (await page.locator(sel).first().innerText()).replace(/\s+/g, ' ');
const shot = async (name, p = page) => {
  shotNo += 1;
  await p.evaluate(() => window.scrollTo(0, 0));
  await p.waitForTimeout(200);
  await p.screenshot({ path: join(SHOTS, `${String(shotNo).padStart(2, '0')}-${name}.png`), fullPage: true });
};
const storesInStorage = () => page.evaluate(() => JSON.parse(localStorage.getItem('ph.v1.stores') || '[]'));
// 周辺のお店の検索が終わるまで待つ（見つかった分から先に出るので）
const searchDone = (p = page) => p.waitForFunction(() => document.querySelector('.osm-row') && !document.querySelector('.loc-line.is-busy, .osm-busy'));
const osmTexts = async (p = page) => (await p.locator('.osm-row').allInnerTexts()).map((t) => t.replace(/\s+/g, ' '));

await page.goto(BASE);
await page.waitForSelector('.view');

step('記録: 周辺のお店（地図データ）から選んで、新しいお店として登録');
await page.click('#tabbar [data-tab="record"]');
await page.fill('[data-ref="productQuery"]', '牛乳');
await page.click('[data-act="new-product"]');
await page.click('[data-new-cat="卵・乳製品"]');
await searchDone();
assert.match(await text('.loc-line'), /現在地の近く（誤差 ±20m）/);
assert.equal(await page.locator('.loc-line.is-warn').count(), 0, '誤差が小さいときは注意を出さない');
let osmRows = await osmTexts();
assert.equal(osmRows.length, 5, 'スーパーなど＋コンビニ（同じお店は1つ）');
assert.match(osmRows[0], /^イオン テスト店 スーパー 40m$/, 'lookup で支店名つきに');
assert.match(osmRows[1], /^ローソン コンビニ ・ テスト町 30m$/, 'lookup にないお店は Photon の名前＋町名。イオンより近いがコンビニなので後ろ');
assert.match(osmRows[2], /^セブン-イレブン テスト一丁目店 コンビニ 60m$/);
assert.match(osmRows[3], /^テストドラッグ 駅前店 ドラッグストア 130m$/);
assert.match(osmRows[4], /^業務スーパー テスト店 スーパー 330m$/);
assert.deepEqual(calls, { photon: 2, lookup: 1, search: 0, overpass: 0 }, 'Photon 2回（スーパーなど・コンビニなど）＋ lookup 1回だけ');
assert.match(await text('[data-ref="store"]'), /© OpenStreetMap contributors/);
assert.doesNotMatch(await text('[data-ref="store"]'), /混んで/);
await shot('record-osm-list');
await page.click('.osm-row >> text=イオン テスト店');
assert.match(await text('[data-ref="store"]'), /イオン テスト店 新しいお店として登録します ・ ここから40m/);
await page.fill('[data-ref="price"]', '198');
await page.fill('[data-ref="amount"]', '1');
await page.selectOption('[data-ref="unit"]', 'L');
await page.click('form [type="submit"]');
await page.waitForSelector('.view .list a.row');
let stores = await storesInStorage();
const aeon = stores.find((s) => s.name === 'イオン テスト店');
assert.ok(aeon, 'イオン テスト店が登録されている');
assert.equal(aeon.lat, 35.0004);
assert.equal(aeon.lng, 135);
assert.equal(aeon.osmId, 'way/1001');
assert.equal(aeon.chain, 'イオン');
assert.equal(aeon.area, undefined, '町名などの表示用の値は保存しない');

step('ホーム: 「近くにいます」バナー');
await page.waitForSelector('.here-banner');
assert.match(await text('.here-banner'), /イオン テスト店 の近くにいます/);
await shot('home-here-banner');

step('記録: 近くの登録済みのお店が自動で選ばれる');
await page.click('#tabbar [data-tab="record"]');
await page.waitForSelector('.row-meta.is-accent');
assert.match(await text('[data-ref="store"]'), /イオン テスト店.*ここから40m.*近くのお店を自動で選びました/);
await shot('record-auto-selected');

step('記録: お店を変える → 近くの登録済み＋まだ登録していないお店（地図データは使い回し）');
await page.click('[data-act="change-store"]');
await page.waitForSelector('.osm-row');
assert.match(await text('[data-pick-store]'), /イオン テスト店\s*40m/);
const rows2 = await osmTexts();
assert.equal(rows2.length, 4, '登録済みのイオンは候補から消える');
assert.deepEqual(calls, { photon: 2, lookup: 1, search: 0, overpass: 0 }, '同じ場所ではキャッシュを使う');
assert.match(await text('.osm-credit'), /今日探した結果/);

step('アプリを開き直しても、前に探した結果を使う（問い合わせない）');
await page.goto(BASE); // ホームから開き直す
await page.waitForSelector('.view');
await page.click('#tabbar [data-tab="record"]');
await page.click('[data-act="change-store"]');
await page.waitForSelector('.osm-row');
assert.equal(calls.photon, 2);
step('「探し直す」で問い合わせ直す');
await page.click('[data-act="search-osm-force"]');
await searchDone();
assert.equal(await page.locator('.osm-row').count(), 4);
assert.doesNotMatch(await text('.osm-credit'), /探した結果/);
assert.deepEqual(calls, { photon: 4, lookup: 2, search: 0, overpass: 0 });

step('lookup だけつながらなくても、Photon の名前と町名で出る');
down.lookup = true;
await page.click('[data-act="search-osm-force"]');
await searchDone();
osmRows = await osmTexts();
assert.equal(osmRows.length, 4);
assert.match(osmRows.join('\n'), /^セブン-イレブン コンビニ ・ テスト町 60m$/m);
assert.equal(calls.photon, 6);
down.lookup = false;

step('Photon につながらないときは、Nominatim と Overpass で探す（1つ目のサーバーが混んでいれば次へ）');
down.photon = true;
busyHosts = new Set(['overpass-api.de']);
await page.click('[data-act="search-osm-force"]');
await searchDone();
const rowsDown = await osmTexts();
assert.equal(rowsDown.length, 3, 'Overpass と Nominatim の結果をまとめる（同じお店は1つ・登録済みは除く）');
assert.match(rowsDown.join('\n'), /テストドラッグ 駅前店/);
assert.equal(await page.locator('[data-ref="store"] .loc-line.is-error').count(), 0, 'エラーは出ない');
assert.equal(calls.search, 3, 'スーパー・コンビニ・ドラッグストアを1回ずつ');
assert.equal(calls.overpass, 1);
assert.deepEqual(hostCalls, { 'overpass-api.de': 1, 'maps.mail.ru': 1 }, '混んでいた（429）ので次のサーバーが答えた');

step('どこにもつながらないときは、前に探した結果を出す');
down.nominatim = true;
down.overpass = true;
await page.click('[data-act="search-osm-force"]');
await searchDone();
assert.equal(await page.locator('.osm-row').count(), 3);
assert.match(await text('[data-ref="store"]'), /いまはつながらないので、前に探した結果を出しています/);
Object.assign(down, { photon: false, nominatim: false, overpass: false });
await shot('record-overpass-down');
await page.click('.osm-row >> text=業務スーパー テスト店');
await page.fill('[data-ref="productQuery"]', '牛乳');
await page.click('[data-pick-product]');
await page.fill('[data-ref="price"]', '178');
await page.fill('[data-ref="amount"]', '1');
assert.match(await text('[data-ref="verdict"]'), /過去最安/);
await page.click('[data-act="save"]');
await page.waitForSelector('.view .list a.row');

step('お店一覧: 近い順と距離');
await page.click('#tabbar [data-tab="stores"]');
await page.waitForSelector('.view .list a.row .distance');
await page.click('[data-seg="sort"] [data-value="near"]');
await page.waitForFunction(() => /現在地から近い順/.test(document.querySelector('.view').innerText));
const names = await page.locator('.view .list .row-title').allInnerTexts();
assert.deepEqual(names, ['イオン テスト店', '業務スーパー テスト店']);
const dists = await page.locator('.view .list .distance').allInnerTexts();
assert.deepEqual(dists, ['40m', '330m']);
await shot('stores-near');

step('お店ページ: 地図リンクと距離');
await page.click('.view .list a.row >> text=業務スーパー テスト店');
await page.waitForSelector('[data-ref="distance"]:not([hidden])');
assert.match(await text('[data-ref="distance"]'), /ここから 330m/);
const mapHref = await page.getAttribute('a[href^="https://maps.apple.com/"]', 'href');
assert.match(mapHref, /^https:\/\/maps\.apple\.com\/\?ll=35\.003,135&q=/);
await shot('store-detail');

step('お店を追加: 近くのお店から選ぶ');
await page.click('#tabbar [data-tab="stores"]');
await page.click('a[href="#/stores/new"]');
await page.waitForSelector('.osm-row');
const rows3 = await page.locator('.osm-row').allInnerTexts();
assert.equal(rows3.length, 2);
await shot('store-new-osm');
await page.click('.osm-row >> text=セブン-イレブン テスト一丁目店');
assert.equal(await page.inputValue('[data-ref="name"]'), 'セブン-イレブン テスト一丁目店');
assert.equal(await page.inputValue('[data-ref="chain"]'), 'セブン-イレブン');
assert.match(await text('[data-ref="locBox"]'), /登録済み/);
await page.click('[data-act="save"]');
await page.waitForSelector('.product-tags');
assert.match(await text('.product-tags'), /位置あり/);

step('お店を追加: 自分で入力して「いまの場所にする」');
await page.click('#tabbar [data-tab="stores"]');
await page.click('a[href="#/stores/new"]');
await page.fill('[data-ref="name"]', 'テスト八百屋');
await page.click('[data-act="set-here"]');
await page.waitForFunction(() => /登録済み（誤差 ±20m）/.test(document.querySelector('[data-ref="locBox"]').innerText));
await page.click('[data-act="save"]');
await page.waitForSelector('.product-tags');
stores = await storesInStorage();
const yaoya = stores.find((s) => s.name === 'テスト八百屋');
assert.equal(yaoya.lat, 35);
assert.equal(yaoya.lng, 135);
assert.equal(yaoya.osmId, null);

step('記録: 手入力の新しいお店に、いまの場所を付ける');
await page.click('#tabbar [data-tab="record"]');
await page.fill('[data-ref="productQuery"]', '牛乳');
await page.click('[data-pick-product]');
await page.click('[data-act="change-store"]');
await page.click('[data-act="new-store"]');
await page.fill('[data-ref="newStoreName"]', 'テスト商店');
assert.equal(await page.isChecked('[data-ref="newStoreUseLoc"]'), true);
await page.fill('[data-ref="price"]', '210');
await page.fill('[data-ref="amount"]', '1');
await page.click('[data-act="save"]');
// 保存すると前の画面（ここではお店ページ）に戻る
await page.waitForFunction(() => !location.hash.startsWith('#/record'));
stores = await storesInStorage();
assert.equal(stores.find((s) => s.name === 'テスト商店').lat, 35);

step('設定: 地図データ検索をオフにすると問い合わせない');
const callsBefore = JSON.stringify(calls);
await page.click('#tabbar [data-tab="settings"]');
await page.click('label[for="st-osm"]');
await page.waitForFunction(() => JSON.parse(localStorage.getItem('ph.v1.settings')).onlineStoreSearch === false);
await shot('settings-location');
await page.click('#tabbar [data-tab="record"]');
await page.click('[data-act="change-store"]');
await page.waitForSelector('.loc-line');
await page.waitForTimeout(300);
assert.equal(await page.locator('.osm-row, [data-act="search-osm"]').count(), 0);
assert.equal(JSON.stringify(calls), callsBefore);
await page.click('[data-act="cancel"]');

step('設定: 位置情報をオフにすると現在地の表示も出ない');
await page.click('#tabbar [data-tab="settings"]');
await page.click('label[for="st-loc"]');
await page.waitForFunction(() => JSON.parse(localStorage.getItem('ph.v1.settings')).autoSuggestStore === false);
await page.click('#tabbar [data-tab="record"]');
await page.click('[data-act="change-store"]');
await page.waitForTimeout(300);
assert.equal(await page.locator('.loc-line, [data-act="locate"]').count(), 0);
await context.close();

// ---------------- 位置情報を許可していない場合 ----------------
step('許可なし: 勝手に聞かず、ボタンを押すとわかりやすいエラー');
const b = await newPage({ grant: false });
await b.page.goto(BASE);
await b.page.waitForSelector('.view');
await b.page.click('#tabbar [data-tab="record"]');
await b.page.waitForSelector('[data-act="locate"]');
await b.page.click('[data-act="locate"]');
await b.page.waitForSelector('.loc-line.is-error');
assert.match(await b.page.locator('.loc-line.is-error').innerText(), /位置情報が許可されていません/);
await b.context.close();

// ---------------- 位置がおおまかにしかわからない場合 ----------------
step('誤差が大きい（「正確な位置情報」がオフなど）ときは、そう伝える');
const r = await newPage({ grant: true, geolocation: { latitude: 35.0, longitude: 135.0, accuracy: 3200 } });
await r.page.goto(BASE);
await r.page.waitForSelector('.view');
await r.page.click('#tabbar [data-tab="record"]');
await r.page.waitForSelector('.loc-line.is-warn');
assert.match((await r.page.locator('.loc-line').first().innerText()).replace(/\s+/g, ' '), /誤差 ±3\.2km/);
assert.match(await r.page.locator('.loc-line.is-warn').innerText(), /正確な位置情報/);
await searchDone(r.page);
await shot('record-rough-location', r.page);
await r.context.close();

await browser.close();
// 許可なしの位置情報エラーと、わざと返した 429・503 をブラウザが出すログは想定どおり
const unexpected = errors.filter((e) => !/User denied Geolocation/i.test(e) && !/status of (429|503) /.test(e));
if (unexpected.length) {
  console.error('エラーが出ました:\n' + unexpected.join('\n'));
  process.exit(1);
}
console.log(`\nOK（Photon ${calls.photon}回・lookup ${calls.lookup}回・Nominatim の検索 ${calls.search}回・Overpass ${calls.overpass}回、スクリーンショット: ${SHOTS}）`);
