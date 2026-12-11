// 商品一覧（ホーム）
import { html, mount, appBar, emptyState, isStandalone, isMobile, isIOS, ask } from '../ui.js';
import * as router from '../router.js';
import { scanBarcode } from '../scanner.js';
import { icons } from '../icons.js';
import * as state from '../state.js';
import * as images from '../images.js';
import { matches } from '../search.js';
import { relativeDay, todayStr, daysBetween } from '../format.js';
import { DEFAULT_CATEGORIES } from '../defaults.js';
import { thumb, priceTag, allSummaries, storeName, productsTabs, productSort, sortSelect, saveProductSort } from './common.js';
import * as geo from '../geo.js';
import { canAutoLocate } from './location.js';
import { savingsTile } from './savings.js';
import { isStockShown, isLow, stockOf, stockUnitOf, fmtStock } from '../stock.js';
import { productComparator } from '../sorting.js';
import { barcodeEntries } from '../sizes.js';

// 画面を作り直しても検索条件は残す（並び順は設定に保存して、リスト・在庫と共通）
// here: 最後にわかった「近くにいるお店」（描き直すときに、待たずにすぐ出す。2分たったら使わない）
const ui = { query: '', category: '', here: null };
const HERE_KEEP_MS = 2 * 60 * 1000;

function installHint() {
  const m = state.meta();
  if (isStandalone() || !isMobile() || m.installHintDismissed) return '';
  const how = isIOS() ? 'Safari の共有ボタン →「ホーム画面に追加」' : 'ブラウザのメニュー →「ホーム画面に追加」';
  return html`<div class="notice">
    <p class="notice-title">📲 ホーム画面に追加して使うのがおすすめ</p>
    <p class="notice-text">${how}で、アプリのように使えます。ブラウザとホーム画面のアプリではデータが別々なので、記録はホーム画面のアプリで始めてください。</p>
    <div class="notice-actions"><button type="button" class="btn is-small" data-act="dismiss-install">閉じる</button></div>
  </div>`;
}

function backupHint() {
  const m = state.meta();
  const today = todayStr();
  if (state.records().length < 10) return '';
  const last = m.lastBackupAt ? m.lastBackupAt.slice(0, 10) : null;
  if (last && daysBetween(last, today) < 30) return '';
  if (m.backupHintSnoozedAt && daysBetween(m.backupHintSnoozedAt.slice(0, 10), today) < 7) return '';
  return html`<div class="notice">
    <p class="notice-title">💾 ${last ? '30日以上バックアップしていません' : 'バックアップしておきませんか？'}</p>
    <p class="notice-text">データはこの端末の中だけにあります。もしものために、ときどき書き出しておくと安心です。</p>
    <div class="notice-actions">
      <a class="btn is-small is-primary" href="#/settings">バックアップする</a>
      <button type="button" class="btn is-small" data-act="snooze-backup">あとで</button>
    </div>
  </div>`;
}

// 集計（summary）を設定の並び順に
function sortItems(items) {
  const latest = new Map(items.map((s) => [s.product.id, s.latest?.record || null]));
  const cmp = productComparator(productSort(), (p) => latest.get(p.id));
  return items.sort((a, b) => cmp(a.product, b.product));
}

// 家にあるもの・少ないものだけ 🏠 を出す（0 のものまで出すとうるさいので）
function stockBadge(p) {
  if (!isStockShown(p)) return '';
  const low = isLow(p);
  if (!low && stockOf(p) <= 0) return '';
  return html` <span class="badge ${low ? 'is-warn' : 'is-stock'}">🏠 ${fmtStock(stockOf(p))}${stockUnitOf(p)}</span>`;
}

function rowHtml(sum, mode, today) {
  const p = sum.product;
  const best = sum.best;
  return html`<li data-key="product:${p.id}"><a class="row" href="#/products/${p.id}">
    ${thumb(p)}
    <span class="row-main">
      <span class="row-title">${p.name}</span>
      ${best
        ? html`<span class="row-sub">最安 <strong>${storeName(best.storeId)}</strong>${best.stale ? html` <span class="badge is-stale">古い</span>` : ''}${best.saleOnly ? html` <span class="badge is-sale">特売</span>` : ''}</span>
           <span class="row-meta">${sum.stores.length}店舗 ・ ${relativeDay(sum.latest.record.date, today)}${stockBadge(p)}</span>`
        : html`<span class="row-sub">まだ記録がありません${stockBadge(p)}</span>`}
    </span>
    ${best ? html`<span class="row-end">${priceTag(best.rankPrice, p, mode)}</span>` : ''}
    ${icons.chevron}
  </a></li>`;
}

function renderList(listEl, summaries) {
  const mode = state.settings().priceDisplay;
  const today = todayStr();
  const filtered = summaries.filter((s) => {
    if (ui.category && s.product.category !== ui.category) return false;
    return matches(ui.query, s.product.name, s.product.category, s.product.memo, ...barcodeEntries(s.product).flatMap((e) => [e.code, e.label]));
  });
  if (!filtered.length) {
    mount(listEl, html`<li class="list-empty">「${ui.query || ui.category}」に合う商品はありません</li>`);
    return;
  }
  mount(listEl, sortItems(filtered).map((s) => rowHtml(s, mode, today)));
  images.hydrate(listEl);
}

// バーコードを読んで、登録済みの商品なら開く。まだなら記録の画面へ（読んだ番号を持っていく）
async function scanFromHome() {
  const code = await scanBarcode({ note: '登録済みの商品なら、その商品を開きます' });
  if (!code) return;
  const p = state.productByBarcode(code);
  if (p) {
    router.navigate(`/products/${p.id}?size=${code}`); // そのサイズ（JAN）の比べ方で開く
    return;
  }
  const v = await ask({
    title: 'まだ登録されていないバーコードです',
    message: `${code}\n値段を記録するときに、商品を選ぶ（または新しく登録する）と、このバーコードを登録します。`,
    buttons: [
      { label: 'キャンセル', value: null, style: 'cancel' },
      { label: '値段を記録する', value: 'record', style: 'primary' },
    ],
  });
  if (v === 'record') router.navigate(`/record?jan=${code}`);
}

// 「📍 〇〇店の近くにいます」（位置情報が許可済みのときだけ。勝手に許可は聞かない）
function hereBannerHtml(store) {
  if (!store) return '';
  return html`<div class="here-banner">
    <p class="here-text">📍 <strong>${store.name}</strong> の近くにいます</p>
    <div class="here-actions">
      <a class="btn is-small is-primary" href="#/record?store=${store.id}">${icons.plus}<span>ここで記録</span></a>
      <a class="btn is-small" href="#/stores/${store.id}">このお店で安いもの</a>
    </div>
  </div>`;
}

function rememberedHere() {
  if (!ui.here || Date.now() - ui.here.at > HERE_KEEP_MS) return null;
  return state.store(ui.here.id);
}

// 現在地を確かめて、変わったときだけ差し替える（同じなら何もしない＝画面が動かない）
async function updateHereBanner(el) {
  const shown = rememberedHere();
  if (!state.stores().some(geo.hasLocation) || !(await canAutoLocate())) return;
  let pos;
  try {
    pos = await geo.getPosition({ maxAgeMs: HERE_KEEP_MS });
  } catch {
    return;
  }
  const store = geo.autoPick(geo.nearbyStores(state.stores(), pos, 300), pos, { maxDistance: 150, maxAccuracy: 150 });
  ui.here = store ? { id: store.id, at: Date.now() } : null;
  const box = el.querySelector('[data-ref="here"]');
  if (!box || !el.isConnected || (store?.id || null) === (shown?.id || null)) return;
  mount(box, hereBannerHtml(store));
}

export default {
  live: true,
  render(el) {
    const summaries = allSummaries();
    const used = new Set(state.products().map((p) => p.category).filter(Boolean));
    const order = (state.settings().categories || DEFAULT_CATEGORIES).map((c) => c.name);
    const categories = [...used].sort((a, b) => {
      const ia = order.indexOf(a);
      const ib = order.indexOf(b);
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.localeCompare(b, 'ja');
    });
    if (ui.category && !used.has(ui.category)) ui.category = '';

    mount(el, html`
      ${appBar({ title: '商品', center: productsTabs('products'), right: html`<a class="appbar-btn" href="#/products/new" aria-label="商品を追加">${icons.plus}</a>` })}
      <div class="page">
        <div data-ref="here">${hereBannerHtml(rememberedHere())}</div>
        ${savingsTile()}
        ${installHint()}
        ${backupHint()}
        ${summaries.length
          ? html`
            <div class="toolbar">
              <label class="search">
                ${icons.search}
                <input type="search" placeholder="商品をさがす" value="${ui.query}" data-ref="q" autocomplete="off" enterkeyhint="search" aria-label="商品をさがす">
                <button type="button" class="search-btn" data-act="scan" aria-label="バーコードで商品を探す">${icons.barcode}</button>
              </label>
              ${sortSelect()}
            </div>
            ${categories.length > 1
              ? html`<div class="chips" role="group" aria-label="カテゴリで絞り込む">
                  <button type="button" class="chip" data-cat="" aria-pressed="${String(!ui.category)}">すべて</button>
                  ${categories.map((c) => html`<button type="button" class="chip" data-cat="${c}" aria-pressed="${String(ui.category === c)}">${c}</button>`)}
                </div>`
              : ''}
            <ul class="card list" data-ref="list"></ul>`
          : emptyState({
              emoji: '🛒',
              title: 'まだ商品がありません',
              text: 'お店で見た値段と量を記録すると、100gあたりの値段などで比べられます。',
              action: html`<a class="btn is-primary" href="#/record">${icons.plus}<span>最初の記録をする</span></a>`,
            })}
      </div>`);

    const listEl = el.querySelector('[data-ref="list"]');
    if (listEl) renderList(listEl, summaries);
    updateHereBanner(el);

    el.addEventListener('input', (e) => {
      if (e.target.dataset.ref === 'q') {
        ui.query = e.target.value;
        renderList(listEl, summaries);
      }
    });
    el.addEventListener('change', (e) => {
      if (e.target.dataset.ref === 'sort') saveProductSort(e.target.value);
    });
    el.addEventListener('click', (e) => {
      const chip = e.target.closest('[data-cat]');
      if (chip) {
        ui.category = chip.dataset.cat;
        for (const c of el.querySelectorAll('[data-cat]')) c.setAttribute('aria-pressed', String(c === chip));
        renderList(listEl, summaries);
        return;
      }
      const act = e.target.closest('[data-act]')?.dataset.act;
      if (act === 'scan') scanFromHome();
      if (act === 'dismiss-install') state.updateMeta({ installHintDismissed: true });
      if (act === 'snooze-backup') state.updateMeta({ backupHintSnoozedAt: new Date().toISOString() });
    });
    // Enter で検索欄を閉じる（キーボードを下げる）
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && e.target.dataset.ref === 'q') e.target.blur();
    });
  },
};
