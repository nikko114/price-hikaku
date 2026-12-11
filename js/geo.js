// 位置情報と、OpenStreetMap のデータを使った周辺のお店検索
//   1) Photon（近い順に返してくれる検索サーバー）で、お店の種類を指定して探す
//   2) Nominatim の lookup で、支店名・チェーン名をくわしくする（Photon の結果には支店名がない）
//   3) Photon につながらないときは、Nominatim（種類ごとの検索）と Overpass API で探す
// 前半は DOM に触らない純粋関数（tests/geo.test.js でテスト）
import { normalizeText } from './search.js';

// 公開されている Overpass API のサーバー（つながらなければ次へ。どれも無料・登録不要）
// https://wiki.openstreetmap.org/wiki/Overpass_API#Public_Overpass_API_instances
// 返事に10秒以上かかったり、壊れていたりすることがあるので、Photon が使えないときの予備にだけ使う
export const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
];

// 探すお店の種類（OpenStreetMap の shop=…）
export const SHOP_LABELS = {
  supermarket: 'スーパー',
  convenience: 'コンビニ',
  chemist: 'ドラッグストア',
  wholesale: '業務用・卸売',
  department_store: '百貨店',
  mall: 'ショッピングモール',
  variety_store: '100円ショップ・雑貨',
  doityourself: 'ホームセンター',
  hardware: 'ホームセンター',
  general: '商店',
  greengrocer: '八百屋',
  butcher: '精肉店',
  seafood: '鮮魚店',
  alcohol: '酒屋',
  beverages: '飲料',
  bakery: 'パン屋',
  deli: '惣菜',
  frozen_food: '冷凍食品',
  confectionery: '菓子',
  houseware: '生活雑貨',
};
export const SHOP_TYPES = Object.keys(SHOP_LABELS);

// 値段を比べに行くお店（遠くまで探して、一覧でも上に出す）と、コンビニ・専門店など（近くだけ）
export const MAIN_SHOPS = ['supermarket', 'wholesale', 'department_store', 'mall', 'chemist', 'variety_store', 'doityourself', 'hardware', 'greengrocer', 'butcher', 'seafood'];
export const SMALL_SHOPS = SHOP_TYPES.filter((t) => !MAIN_SHOPS.includes(t));
export const SEARCH_RADIUS = 3000; // スーパーなどを探す範囲（m）
export const SMALL_RADIUS = 1000; // コンビニ・専門店を探す範囲（m）
// 並べるとき2倍遠いものとして扱う種類（スーパーやドラッグストアを先に）。
// ショッピングモールは建物全体なので、中のお店（スーパーなど）を先に出す
const LOW_PRIORITY = new Set([...SMALL_SHOPS, 'mall']);
const LOW_WEIGHT = 2;

const EARTH_R = 6371008.8;
const rad = (d) => (d * Math.PI) / 180;

// 2点間の距離（m）
export function distanceM(a, b) {
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_R * Math.asin(Math.min(1, Math.sqrt(s)));
}

// 83 → 80m、1234 → 1.2km
export function fmtDistance(m) {
  if (!Number.isFinite(m)) return '';
  if (m < 995) return `${Math.max(10, Math.round(m / 10) * 10)}m`;
  return `${(m / 1000).toFixed(m < 9950 ? 1 : 0)}km`;
}

export function hasLocation(s) {
  return !!s && Number.isFinite(s.lat) && Number.isFinite(s.lng);
}

// timeout と maxsize を小さめに宣言すると、混んでいるサーバーでも受け付けてもらいやすい
export function buildOverpassQuery({ lat, lng }, radius = 500, limit = 60) {
  return `[out:json][timeout:10][maxsize:67108864];nwr["shop"~"^(${SHOP_TYPES.join('|')})$"](around:${Math.round(radius)},${lat.toFixed(6)},${lng.toFixed(6)});out center ${limit};`;
}

// 店名: name ＋ branch（例: セブン-イレブン 丸の内店）。branch がなければ町名で区別する
export function storeNameFromTags(tags = {}) {
  const base = String(tags['name:ja'] || tags.name || tags['brand:ja'] || tags.brand || '').trim();
  if (!base) return '';
  const suffix = String(tags.branch || tags['branch:ja'] || tags['addr:neighbourhood'] || tags['addr:quarter'] || '').trim();
  if (!suffix || base.includes(suffix)) return base;
  return `${base} ${suffix}`;
}

// チェーン名: brand:ja → （branch があれば）name → brand
// （brand は英語のことが多い: FamilyMart など。支店名が分かれていれば name がそのままチェーン名）
export function chainFromTags(tags = {}) {
  const brandJa = String(tags['brand:ja'] || '').trim();
  if (brandJa) return brandJa;
  if (tags.branch || tags['branch:ja']) {
    const name = String(tags['name:ja'] || tags.name || '').trim();
    if (name) return name;
  }
  return String(tags.brand || '').trim();
}

// Overpass の結果 → お店の候補（近い順。同じ名前で40m以内の重複はまとめる）
export function parseOverpass(json, origin) {
  const items = [];
  for (const el of json?.elements || []) {
    const lat = el.lat ?? el.center?.lat;
    const lng = el.lon ?? el.center?.lon;
    const tags = el.tags || {};
    const name = storeNameFromTags(tags);
    if (!name || !Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    items.push({
      osmId: `${el.type}/${el.id}`,
      name,
      chain: chainFromTags(tags),
      shop: tags.shop || '',
      lat,
      lng,
      distance: origin ? distanceM(origin, { lat, lng }) : NaN,
    });
  }
  return dedupeCandidates(items);
}

// 近い順に並べて、同じ OSM の ID・同じ名前で40m以内（建物と点の二重登録など）はまとめる
export function dedupeCandidates(items) {
  const sorted = [...items].sort((a, b) => a.distance - b.distance);
  const result = [];
  const ids = new Set();
  for (const c of sorted) {
    if (ids.has(c.osmId)) continue;
    if (result.some((r) => normalizeText(r.name) === normalizeText(c.name) && distanceM(r, c) < 40)) continue;
    ids.add(c.osmId);
    result.push(c);
  }
  return result;
}

export function mergeCandidates(a, b) {
  return dedupeCandidates([...(a || []), ...(b || [])]);
}

// ---- Nominatim（OpenStreetMap の場所検索）。Overpass が混んでいても使える ----
export const NOMINATIM_URL = 'https://nominatim.openstreetmap.org/search';
// 1回の検索で1種類しか探せないので、よく使う種類だけ（1秒に1回まで、という利用ルール）
export const NOMINATIM_QUERIES = ['supermarket', 'convenience store', 'chemist'];

// 現在地を中心にした四角（Nominatim の viewbox: 西,北,東,南）
export function viewboxAround({ lat, lng }, radius) {
  const dLat = radius / 111320;
  const dLng = radius / (111320 * Math.cos(rad(lat)));
  return [lng - dLng, lat + dLat, lng + dLng, lat - dLat].map((v) => v.toFixed(6)).join(',');
}

// Nominatim の結果（format=jsonv2, extratags=1, namedetails=1）→ お店の候補
export function parseNominatim(list, origin) {
  const items = [];
  for (const x of Array.isArray(list) ? list : []) {
    const lat = parseFloat(x?.lat);
    const lng = parseFloat(x?.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || !x.osm_type || !x.osm_id) continue;
    const tags = { ...(x.extratags || {}), ...(x.namedetails || {}) };
    if (!tags.name && x.name) tags.name = x.name;
    const name = storeNameFromTags(tags);
    if (!name) continue;
    items.push({
      osmId: `${x.osm_type}/${x.osm_id}`,
      name,
      chain: chainFromTags(tags),
      shop: x.category === 'shop' ? x.type : '',
      lat,
      lng,
      distance: origin ? distanceM(origin, { lat, lng }) : NaN,
    });
  }
  return dedupeCandidates(items);
}

// ---- Photon（https://photon.komoot.io）。OpenStreetMap のデータを、近い順に返してくれる ----
export const PHOTON_URL = 'https://photon.komoot.io/reverse';
const OSM_TYPE_NAMES = { N: 'node', W: 'way', R: 'relation' };

// radius は m。種類（shop=…）はいくつでも指定でき、どれかに当てはまるものが返る
export function photonUrl({ lat, lng }, radius, shops, limit) {
  const params = new URLSearchParams({
    lat: lat.toFixed(6),
    lon: lng.toFixed(6),
    radius: String(radius / 1000), // km
    limit: String(limit),
    lang: 'default', // 現地の名前（日本なら日本語）。'ja' は受け付けない
  });
  for (const shop of shops) params.append('osm_tag', `shop:${shop}`);
  return `${PHOTON_URL}?${params}`;
}

// Photon の結果（GeoJSON）→ お店の候補。支店名はないので、町名（area）を区別に使う
export function parsePhoton(json, origin) {
  const items = [];
  for (const f of json?.features || []) {
    const p = f?.properties || {};
    const [lng, lat] = f?.geometry?.coordinates || [];
    const type = OSM_TYPE_NAMES[p.osm_type];
    const name = String(p.name || '').trim();
    if (!type || !p.osm_id || !name || !Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    items.push({
      osmId: `${type}/${p.osm_id}`,
      name,
      chain: '',
      shop: p.osm_key === 'shop' ? String(p.osm_value || '') : '',
      area: [p.locality, p.district].map((x) => String(x || '').trim()).find((x) => x && !/^[\d\s-]+$/.test(x)) || '',
      lat,
      lng,
      distance: origin ? distanceM(origin, { lat, lng }) : NaN,
    });
  }
  return dedupeCandidates(items);
}

// Nominatim の lookup（OSM の ID から、すべてのタグを取る。1回50件まで）
export const NOMINATIM_LOOKUP_URL = 'https://nominatim.openstreetmap.org/lookup';
export const LOOKUP_MAX = 50;

export function nominatimLookupUrl(osmIds) {
  const ids = osmIds.slice(0, LOOKUP_MAX).map((id) => {
    const [type, num] = String(id).split('/');
    return `${type.charAt(0).toUpperCase()}${num}`;
  });
  const params = new URLSearchParams({ osm_ids: ids.join(','), format: 'jsonv2', extratags: '1', namedetails: '1', 'accept-language': 'ja' });
  return `${NOMINATIM_LOOKUP_URL}?${params}`;
}

// lookup の結果で、名前（支店名つき）とチェーン名をくわしくする。見つからないものはそのまま
export function enrichCandidates(items, lookupList) {
  const tagsById = new Map();
  for (const x of Array.isArray(lookupList) ? lookupList : []) {
    if (!x?.osm_type || !x.osm_id) continue;
    const tags = { ...(x.extratags || {}), ...(x.namedetails || {}) };
    if (!tags.name && x.name) tags.name = x.name;
    tagsById.set(`${x.osm_type}/${x.osm_id}`, tags);
  }
  return dedupeCandidates(
    items.map((c) => {
      const tags = tagsById.get(c.osmId);
      if (!tags) return c;
      const hasBranch = !!(tags.branch || tags['branch:ja']);
      // 支店名がわかれば、区別のための町名はいらない
      return { ...c, name: storeNameFromTags(tags) || c.name, chain: chainFromTags(tags) || c.chain, area: hasBranch ? '' : c.area };
    }),
  );
}

// 並べる順: 近い順。ただしコンビニ・専門店・モールは2倍遠いものとして扱う（スーパーやドラッグストアを先に）
export function rankCandidates(items) {
  const score = (c) => c.distance * (LOW_PRIORITY.has(c.shop) ? LOW_WEIGHT : 1);
  return [...items].sort((a, b) => score(a) - score(b) || a.distance - b.distance);
}

const nameKey = (s) => normalizeText(s).replace(/\s/g, '');

// すでに登録してあるお店は候補から外す（OSM の ID が同じ・同じ名前で近い・同じ名前で位置なし）
export function excludeRegistered(candidates, stores) {
  const osmIds = new Set(stores.map((s) => s.osmId).filter(Boolean));
  return candidates.filter((c) => {
    if (osmIds.has(c.osmId)) return false;
    const key = nameKey(c.name);
    return !stores.some((s) => nameKey(s.name) === key && (!hasLocation(s) || distanceM(s, c) < 300));
  });
}

// 位置が登録されているお店を、近い順に（radius m 以内）
export function nearbyStores(stores, pos, radius = 300) {
  return stores
    .filter(hasLocation)
    .map((store) => ({ store, distance: distanceM(pos, store) }))
    .filter((x) => x.distance <= radius)
    .sort((a, b) => a.distance - b.distance);
}

// 自動で選んでよいお店: いちばん近い店が maxDistance 以内、GPS の誤差が maxAccuracy 以下、
// 2番目の店と margin 以上はなれている（紛らわしいときは選ばない）
export function autoPick(nearby, pos, { maxDistance = 150, maxAccuracy = 100, margin = 30 } = {}) {
  const [first, second] = nearby;
  if (!first || !pos || !(pos.accuracy <= maxAccuracy) || first.distance > maxDistance) return null;
  if (second && second.distance - first.distance < margin) return null;
  return first.store;
}

// ---- 周辺のお店の検索結果のキャッシュ（端末に保存。同じあたりでは問い合わせない） ----
// 一部のサーバーにしかつながらなかった結果（partial）は、つながらないときの予備にだけ使う
export const OSM_CACHE_TTL = 7 * 24 * 60 * 60 * 1000; // 7日はそのまま使う
export const OSM_CACHE_STALE_MAX = 60 * 24 * 60 * 60 * 1000; // つながらないときは60日前の結果まで使う
export const OSM_CACHE_REUSE_M = 150; // 前に探した地点から150m以内なら使い回す
const OSM_CACHE_MAX = 40;

// 使える検索結果（maxAge 以内・同じ半径・いちばん近い地点）
export function findCachedCell(cache, pos, radius, now, maxAge, { allowPartial = false } = {}) {
  let best = null;
  for (const cell of Object.values(cache || {})) {
    if (!cell || cell.radius !== radius || !Array.isArray(cell.items) || !(now - cell.at <= maxAge)) continue;
    if (cell.partial && !allowPartial) continue;
    const d = distanceM(pos, cell);
    if (d > OSM_CACHE_REUSE_M) continue;
    if (!best || d < best.d) best = { cell, d };
  }
  return best ? best.cell : null;
}

// キャッシュの結果を、いまの場所からの距離で並べ直す
export function itemsFromCell(cell, pos, radius) {
  return rankCandidates(
    cell.items.map((c) => ({ ...c, distance: distanceM(pos, c) })).filter((c) => c.distance <= radius + OSM_CACHE_REUSE_M),
  );
}

export function addCell(cache, pos, radius, items, now, { partial = false } = {}) {
  const key = `${pos.lat.toFixed(3)},${pos.lng.toFixed(3)},${radius}`;
  // eslint-disable-next-line no-unused-vars
  const cell = { lat: pos.lat, lng: pos.lng, radius, at: now, items: items.map(({ distance, ...rest }) => rest) };
  if (partial) cell.partial = true;
  const entries = Object.entries({ ...cache, [key]: cell })
    .filter(([, c]) => c && now - c.at <= OSM_CACHE_STALE_MAX)
    .sort((a, b) => b[1].at - a[1].at)
    .slice(0, OSM_CACHE_MAX);
  return Object.fromEntries(entries);
}

// Overpass は混んでいると、HTTP 200 のまま remark にエラーを入れて返すことがある
export function overpassFailed(json) {
  if (!json || !Array.isArray(json.elements)) return true;
  return json.elements.length === 0 && /runtime error|timed out|timeout|out of memory|rate_limited|too many/i.test(json.remark || '');
}

export function mapsUrl(store) {
  const q = encodeURIComponent(store.name);
  return hasLocation(store) ? `https://maps.apple.com/?ll=${store.lat},${store.lng}&q=${q}` : `https://maps.apple.com/?q=${q}`;
}

// ---------------- ここから下はブラウザ専用 ----------------

export class GeoError extends Error {
  constructor(kind) {
    super(kind);
    this.name = 'GeoError';
    this.kind = kind;
  }
}

export function geoErrorMessage(err) {
  switch (err?.kind) {
    case 'denied':
      return '位置情報が許可されていません。iPhone の「設定 → プライバシーとセキュリティ → 位置情報サービス → Safari Webサイト」を「使用中のみ」にしてください。';
    case 'timeout':
      return '現在地がなかなかわかりません（屋内だと時間がかかることがあります）。';
    case 'unsupported':
      return 'この端末では位置情報を使えません。';
    default:
      return '現在地がわかりませんでした。';
  }
}

export function osmErrorMessage(err) {
  switch (err?.kind) {
    case 'offline':
      return '電波がないので、周辺のお店は探せません。';
    case 'busy':
      return '地図データの検索サーバーが混んでいて、周辺のお店を探せませんでした。少し待ってから「もう一度」を押してください。';
    case 'osmTimeout':
      return '地図データの検索サーバーから返事がありませんでした（電波が弱いかもしれません）。';
    default:
      return '周辺のお店を探せませんでした（通信エラー）。';
  }
}

// 誤差がこれより大きいと、近くのお店を正しく選べない（iPhone の「正確な位置情報」がオフなど）
export const ROUGH_ACCURACY_M = 300;
export function isRoughPosition(pos) {
  return !!pos && !(pos.accuracy <= ROUGH_ACCURACY_M);
}

let lastPos = null; // { lat, lng, accuracy, at }
let sessionGranted = false; // この起動中に一度でも取れたら、次からは自動で取りにいってよい

export function isSupported() {
  return typeof navigator !== 'undefined' && 'geolocation' in navigator;
}

export async function permissionState() {
  if (sessionGranted) return 'granted';
  try {
    const st = await navigator.permissions.query({ name: 'geolocation' });
    return st.state; // 'granted' | 'denied' | 'prompt'
  } catch {
    return 'unknown';
  }
}

export function cachedPosition(maxAgeMs = 120_000) {
  return lastPos && Date.now() - lastPos.at <= maxAgeMs ? lastPos : null;
}

export function getPosition({ maxAgeMs = 60_000, timeout = 15_000 } = {}) {
  const cached = cachedPosition(maxAgeMs);
  if (cached) return Promise.resolve(cached);
  return new Promise((resolve, reject) => {
    if (!isSupported()) {
      reject(new GeoError('unsupported'));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (p) => {
        lastPos = { lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy, at: Date.now() };
        sessionGranted = true;
        resolve(lastPos);
      },
      (err) => reject(new GeoError(err.code === 1 ? 'denied' : err.code === 3 ? 'timeout' : 'unavailable')),
      { enableHighAccuracy: true, timeout, maximumAge: maxAgeMs },
    );
  });
}

// ---- 周辺のお店の検索 ----

const OSM_CACHE_KEY = 'ph.osmCache.v2'; // v1 は 500m の範囲で探した結果（一部だけの結果も入っていた）
const OLD_CACHE_KEYS = ['ph.osmCache.v1', 'ph.osmServer.v1'];
const PREFERRED_KEY = 'ph.osmServer.v2';
const cooldownUntil = new Map(); // 429 などで断られたサーバーは30秒休ませる（利用ルール）
let preferred = null; // 最後に返事をくれた Overpass のサーバーを、次（アプリを開き直したあとも）は最初に使う
try {
  if (typeof localStorage !== 'undefined') {
    for (const key of OLD_CACHE_KEYS) localStorage.removeItem(key);
    preferred = localStorage.getItem(PREFERRED_KEY);
  }
} catch {
  preferred = null;
}

function rememberServer(url) {
  if (preferred === url) return;
  preferred = url;
  try {
    localStorage.setItem(PREFERRED_KEY, url);
  } catch {
    /* 覚えられなくても困らない */
  }
}

function loadOsmCache() {
  try {
    return JSON.parse(localStorage.getItem(OSM_CACHE_KEY)) || {};
  } catch {
    return {};
  }
}

function saveOsmCache(cache) {
  try {
    localStorage.setItem(OSM_CACHE_KEY, JSON.stringify(cache));
  } catch {
    /* 保存できなくても困らない */
  }
}

export function clearOsmCache() {
  try {
    localStorage.removeItem(OSM_CACHE_KEY);
    localStorage.removeItem(PREFERRED_KEY);
  } catch {
    /* なにもしない */
  }
}

function fetchWithTimeout(url, options, ms) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  return fetch(url, { ...options, signal: ctrl.signal }).finally(() => clearTimeout(timer));
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const toGeoError = (err) => (err instanceof GeoError ? err : new GeoError(err?.name === 'AbortError' ? 'osmTimeout' : 'osm'));

// JSON を取ってくる。断られた（429・5xx）ら 'busy'、時間切れは 'osmTimeout'（status に HTTP の番号）
async function fetchJson(url, ms) {
  let res;
  try {
    res = await fetchWithTimeout(url, {}, ms);
  } catch (err) {
    throw toGeoError(err);
  }
  if (!res.ok) {
    const err = new GeoError(res.status === 429 || res.status >= 500 ? 'busy' : 'osm');
    err.status = res.status;
    throw err;
  }
  try {
    return await res.json();
  } catch {
    throw new GeoError('osm');
  }
}

// Photon: スーパーなど（遠くまで）と、コンビニ・専門店（近くだけ）を同時に探す
async function queryPhoton(pos, radius) {
  const requests = [
    photonUrl(pos, radius, MAIN_SHOPS, 40),
    photonUrl(pos, Math.min(radius, SMALL_RADIUS), SMALL_SHOPS, 25),
  ];
  const results = await Promise.allSettled(requests.map((url) => fetchJson(url, 10_000)));
  const ok = results.filter((r) => r.status === 'fulfilled');
  for (const r of results) if (r.status === 'rejected') console.warn('Photon:', r.reason?.kind || r.reason);
  if (!ok.length) throw toGeoError(results[0].reason);
  return { items: mergeCandidates(...ok.map((r) => parsePhoton(r.value, pos))), complete: ok.length === results.length };
}

let nominatimPausedUntil = 0;

function pauseNominatim(err) {
  if (err?.status === 429) nominatimPausedUntil = Date.now() + 60_000; // 断られたら1分休む（利用ルール）
}

// Photon の結果の名前を、Nominatim でくわしくする（支店名・チェーン名）。失敗したらそのまま（ok: false）
async function enrichFromNominatim(items) {
  if (!items.length) return { items, ok: true };
  if (Date.now() < nominatimPausedUntil) return { items, ok: false };
  try {
    const list = await fetchJson(nominatimLookupUrl(rankCandidates(items).map((c) => c.osmId)), 8000);
    return { items: enrichCandidates(items, list), ok: true };
  } catch (err) {
    pauseNominatim(err);
    console.warn('Nominatim lookup:', err?.kind || err);
    return { items, ok: false };
  }
}

/**
 * Overpass のサーバーに順番に問い合わせる。返事が遅ければ hedgeMs 後に次のサーバーにも聞き、
 * 断られたり失敗したらすぐ次へ。最初に返ってきた結果を使う。
 */
function queryOverpass(query, { hedgeMs = 6000, attemptTimeoutMs = 20_000 } = {}) {
  const endpoints = endpointOrder();
  return new Promise((resolve, reject) => {
    let next = 0;
    let running = 0;
    let finished = false;
    let lastErr = null;
    const controllers = new Set();

    const finish = (fn, value) => {
      if (finished) return;
      finished = true;
      for (const c of controllers) c.abort();
      fn(value);
    };

    const launch = () => {
      if (finished) return;
      if (next >= endpoints.length) {
        if (running === 0) finish(reject, lastErr || new GeoError('osm'));
        return;
      }
      const url = endpoints[next];
      next += 1;
      running += 1;
      const ctrl = new AbortController();
      controllers.add(ctrl);
      const timer = setTimeout(() => ctrl.abort(), attemptTimeoutMs);
      const hedge = setTimeout(launch, hedgeMs);
      let failed = false;
      fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: `data=${encodeURIComponent(query)}`,
        signal: ctrl.signal,
      })
        .then(async (res) => {
          if (res.status === 429 || res.status === 406) {
            cooldownUntil.set(url, Date.now() + 30_000);
            throw new GeoError('busy');
          }
          if (!res.ok) throw new GeoError(res.status >= 500 ? 'busy' : 'osm');
          const json = await res.json(); // 壊れたサーバーは HTML のエラーページを 200 で返す → ここで失敗あつかい
          if (overpassFailed(json)) throw new GeoError('busy');
          rememberServer(url);
          finish(resolve, json);
        })
        .catch((err) => {
          failed = true;
          if (finished) return;
          lastErr = toGeoError(err);
          console.warn(`Overpass: ${url} → ${lastErr.kind}`, err);
        })
        .finally(() => {
          clearTimeout(timer);
          clearTimeout(hedge);
          controllers.delete(ctrl);
          running -= 1;
          if (finished) return;
          if (failed && next < endpoints.length) launch(); // 失敗したらすぐ次のサーバーへ
          else if (running === 0 && next >= endpoints.length) finish(reject, lastErr || new GeoError('osm'));
        });
    };

    launch();
  });
}

function endpointOrder(now = Date.now()) {
  const list = [...OVERPASS_ENDPOINTS];
  if (preferred && list.includes(preferred)) {
    list.splice(list.indexOf(preferred), 1);
    list.unshift(preferred);
  }
  const ready = list.filter((url) => !(cooldownUntil.get(url) > now));
  return ready.length ? ready : list;
}

// Nominatim の種類ごとの検索（Photon が使えないときの予備）。1秒あけて順番に。見つかるたびに onItems を呼ぶ
async function queryNominatim(pos, radius, onItems) {
  if (Date.now() < nominatimPausedUntil) throw new GeoError('busy');
  const viewbox = viewboxAround(pos, radius);
  let found = [];
  let ok = 0;
  let lastErr = null;
  for (let i = 0; i < NOMINATIM_QUERIES.length; i += 1) {
    if (i > 0) await wait(1100);
    const params = new URLSearchParams({
      q: NOMINATIM_QUERIES[i],
      format: 'jsonv2',
      limit: '40',
      bounded: '1',
      viewbox,
      extratags: '1',
      namedetails: '1',
      'accept-language': 'ja',
    });
    try {
      const items = parseNominatim(await fetchJson(`${NOMINATIM_URL}?${params}`, 10_000), pos).filter((c) => c.distance <= radius * 1.1);
      found = mergeCandidates(found, items);
      ok += 1;
      onItems(found);
    } catch (err) {
      lastErr = toGeoError(err);
      console.warn(`Nominatim: ${NOMINATIM_QUERIES[i]} → ${lastErr.kind}`, err);
      if (lastErr.status === 429) {
        pauseNominatim(lastErr);
        break;
      }
    }
  }
  if (!ok) throw lastErr || new GeoError('osm');
  return found;
}

// 予備: Nominatim（スーパー・コンビニ・ドラッグストア）と Overpass（ほかの種類も）に同時に聞く
async function searchFallback(pos, radius, add) {
  let found = false;
  let complete = false;
  const errors = [];
  await Promise.all([
    queryOverpass(buildOverpassQuery(pos, radius))
      .then((json) => {
        add(parseOverpass(json, pos));
        found = true;
        complete = true;
      })
      .catch((err) => errors.push(err)),
    queryNominatim(pos, radius, add)
      .then(() => {
        found = true;
      })
      .catch((err) => errors.push(err)),
  ]);
  if (!found) throw errors.find((e) => e?.kind === 'busy') || errors[0] || new GeoError('osm');
  return { complete };
}

/**
 * 周辺のお店を探す（近い順。コンビニ・専門店は後ろ寄り）。見つかった分から onPartial で知らせる。
 * @returns {Promise<{items:object[], cachedAt:number|null, stale?:boolean}>}
 *   cachedAt: 端末に保存してあった結果を使ったときの、その検索の時刻
 *   stale: つながらなかったので古い結果を使った
 */
export async function searchNearbyShops(pos, { radius = SEARCH_RADIUS, force = false, onPartial } = {}) {
  const cache = loadOsmCache();
  if (!force) {
    const cell = findCachedCell(cache, pos, radius, Date.now(), OSM_CACHE_TTL);
    if (cell) return { items: itemsFromCell(cell, pos, radius), cachedAt: cell.at };
  }
  const fallback = () => {
    const stale = findCachedCell(cache, pos, radius, Date.now(), OSM_CACHE_STALE_MAX, { allowPartial: true });
    return stale ? { items: itemsFromCell(stale, pos, radius), cachedAt: stale.at, stale: true } : null;
  };
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    const stale = fallback();
    if (stale) return stale;
    throw new GeoError('offline');
  }

  let items = [];
  let complete = false;
  try {
    const r = await queryPhoton(pos, radius);
    onPartial?.(rankCandidates(r.items));
    const named = await enrichFromNominatim(r.items);
    items = named.items;
    complete = r.complete && named.ok; // 支店名がわからなかったときも、次は探し直す
  } catch (photonErr) {
    // Photon につながらない → 予備（近くだけ。Overpass は広い範囲だと重い）
    const add = (more) => {
      items = mergeCandidates(items, more);
      onPartial?.(rankCandidates(items));
    };
    try {
      complete = (await searchFallback(pos, Math.min(radius, SMALL_RADIUS), add)).complete;
    } catch (err) {
      const stale = fallback();
      if (stale) return stale;
      throw err?.kind ? err : photonErr;
    }
  }
  const ranked = rankCandidates(items);
  saveOsmCache(addCell(loadOsmCache(), pos, radius, ranked, Date.now(), { partial: !complete }));
  return { items: ranked, cachedAt: null };
}
