// 画面どうしで使い回す部品
import { html, raw, appBar, backButton, emptyState, mount, toast, saveErrorMessage } from '../ui.js';
import { unitPriceText } from '../format.js';
import { categoryEmoji } from '../defaults.js';
import { summarize, groupBy } from '../compare.js';
import { todayStr } from '../format.js';
import * as state from '../state.js';
import { isLow } from '../stock.js';
import { PRODUCT_SORTS, normalizeSort, productComparator } from '../sorting.js';
import { cachedImageUrl, imageUrl } from '../images.js';
import { icons } from '../icons.js';

// 商品の写真（なければカテゴリの絵文字 or 名前の1文字目）
// 一度読み込んだ写真はすぐに出す（描き直すたびに、絵文字→写真とちらつかないように）
export function thumb(product, { size = '' } = {}) {
  const fallback = categoryEmoji(product.category, state.settings()) || [...(product.name || '?')][0];
  const variant = size === 'is-hero' ? 'full' : 'thumb';
  const src = product.imageId ? cachedImageUrl(product.imageId, variant) : null;
  return html`<span class="thumb ${size}${src ? ' has-img' : ''}" data-fallback="${fallback}" aria-hidden="true">${
    product.imageId ? html`<img data-img="${product.imageId}" data-variant="${variant}" ${src ? html`src="${src}"` : ''} alt="">` : ''
  }</span>`;
}

// 単価の表示（例: ¥64.4 /100g）
export function priceTag(u, product, mode = state.settings().priceDisplay, cls = '') {
  const t = unitPriceText(u, product, mode);
  return html`<span class="price ${cls}">${t.value}</span><span class="price-unit">${t.suffix}</span>`;
}

export function segmented(name, options, value, { label = '', small = false } = {}) {
  return html`<div class="seg${small ? ' is-small' : ''}" role="group" aria-label="${label || name}" data-seg="${name}">
    ${options.map(([v, text]) => html`<button type="button" data-value="${v}" aria-pressed="${String(String(v) === String(value))}">${text}</button>`)}
  </div>`;
}

// segmented の選択を切り替える（押されたボタンの値を返す）
export function pressSeg(btn) {
  const seg = btn.closest('[data-seg]');
  if (!seg) return null;
  for (const b of seg.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b === btn));
  return btn.dataset.value;
}

export function notFound(el, message = '見つかりませんでした') {
  mount(el, html`${appBar({ title: '', left: backButton('/') })}
    <div class="page">${emptyState({ emoji: '🔍', title: message, action: html`<a class="btn" href="#/" data-replace="true">ホームへ</a>` })}</div>`);
}

// 全商品の集計（商品一覧・お店画面で使う）
export function allSummaries() {
  const s = state.settings();
  const today = todayStr();
  const groups = groupBy(state.records(), (r) => r.productId);
  return state.products().map((p) => summarize(p, groups.get(p.id) || [], { today, staleDays: s.staleDays }));
}

// 商品タブの「商品｜リスト｜在庫」切り替え。上のバーの真ん中に置く（履歴を増やさないよう置き換えで移る）
export function productsTabs(active) {
  const n = state.listItems().filter((x) => !x.checked).length;
  const low = state.products().filter(isLow).length;
  const cur = (name) => (active === name ? raw(' aria-current="page"') : '');
  return html`<nav class="seg-tabs" aria-label="商品・買い物リスト・家の在庫">
    <a href="#/" data-replace="true"${cur('products')}>商品</a>
    <a href="#/list" data-replace="true"${cur('list')}>リスト${n ? html`<span class="count-badge" aria-label="${n}品">${n}</span>` : ''}</a>
    <a href="#/stock" data-replace="true"${cur('stock')}>在庫${low ? html`<span class="count-badge is-warn" aria-label="少ないもの${low}品">${low}</span>` : ''}</a>
  </nav>`;
}

export function storeName(id) {
  return state.store(id)?.name || '（削除されたお店）';
}

// 最初にデータを保存したとき、ブラウザに「消さないで」とお願いする（効くかは端末しだい）
export async function requestPersistOnce() {
  if (state.meta().persistRequested || !navigator.storage?.persist) return;
  try {
    await navigator.storage.persist();
  } catch {
    /* 失敗しても困らない */
  }
  try {
    state.updateMeta({ persistRequested: true });
  } catch {
    /* 容量オーバーでも困らない */
  }
}

// 商品カテゴリの候補（初期カテゴリ＋使われているもの）
export function categoryNames() {
  const names = state.settings().categories.map((c) => c.name);
  for (const p of state.products()) if (p.category && !names.includes(p.category)) names.push(p.category);
  return names;
}

// ---- 商品の並び順（商品・買い物リスト・家の在庫で共通。設定に保存する） ----
export function productSort() {
  return normalizeSort(state.settings().productSort);
}

export function sortSelect() {
  const cur = productSort();
  return html`<select class="sort-select" data-ref="sort" aria-label="並び替え">
    ${PRODUCT_SORTS.map(([v, t]) => html`<option value="${v}" ${cur === v ? 'selected' : ''}>${t}</option>`)}
  </select>`;
}

// 並び順を変える（保存すると画面は描き直される）
export function saveProductSort(value) {
  const v = normalizeSort(value);
  if (v === productSort()) return;
  try {
    state.updateSettings({ productSort: v });
  } catch (err) {
    toast(saveErrorMessage(err));
  }
}

// 商品ID → 集計
export function summaryMap(summaries = allSummaries()) {
  return new Map(summaries.map((s) => [s.product.id, s]));
}

/**
 * 商品を設定の並び順に並べた新しい配列
 * @param {object[]} products
 * @param {Map<string, object>} summaries 商品ID → 集計（「最近の記録順」に使う）
 */
export function sortProducts(products, summaries) {
  return [...products].sort(productComparator(productSort(), (p) => summaries.get(p.id)?.latest?.record || null));
}

// 写真を大きく見る（値札・レシートなど）。写真を押すと原寸と全体表示を切り替える
export async function openPhoto({ id = null, blob = null, label = '写真' } = {}) {
  const src = blob ? URL.createObjectURL(blob) : await imageUrl(id, 'full');
  if (!src) {
    toast('写真を読み込めませんでした');
    return;
  }
  const dlg = document.createElement('dialog');
  dlg.className = 'photo-viewer';
  dlg.setAttribute('aria-label', label);
  mount(dlg, html`<div class="photo-viewer-scroll"><img src="${src}" alt="${label}"></div>
    <button type="button" class="scanner-btn photo-viewer-close" data-act="close">${icons.close}<span>閉じる</span></button>
    <p class="photo-viewer-hint">写真を押すと拡大します</p>`);
  document.body.appendChild(dlg);
  dlg.addEventListener('click', (e) => {
    if (e.target.closest('[data-act="close"]')) dlg.close();
    else if (e.target.tagName === 'IMG') dlg.classList.toggle('is-zoomed');
  });
  dlg.addEventListener('close', () => {
    dlg.remove();
    if (blob) URL.revokeObjectURL(src);
  });
  dlg.showModal();
}
