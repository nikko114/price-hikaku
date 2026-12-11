// 起動・画面の切り替え・Service Worker
import * as state from './state.js';
import * as router from './router.js';
import * as images from './images.js';
import { toast, isStandalone } from './ui.js';
import ProductsView from './views/products.js';
import ListView from './views/list.js';
import StockView from './views/stock.js';
import SavingsView from './views/savings.js';
import CategoriesView from './views/categories.js';
import ProductView from './views/product.js';
import ProductFormView from './views/productForm.js';
import RecordFormView from './views/recordForm.js';
import StoresView from './views/stores.js';
import StoreView from './views/store.js';
import StoreFormView from './views/storeForm.js';
import CalcView from './views/calc.js';
import SettingsView from './views/settings.js';
import { notFound } from './views/common.js';
import { setupSwipe } from './swipe.js';

// modal: true の画面（入力フォーム）は下のタブを隠す
const ROUTES = [
  { pattern: /^\/$/, view: ProductsView, tab: 'products' },
  { pattern: /^\/list$/, view: ListView, tab: 'products' },
  { pattern: /^\/stock$/, view: StockView, tab: 'products' },
  { pattern: /^\/savings$/, view: SavingsView, tab: 'products' },
  { pattern: /^\/products\/new$/, view: ProductFormView, modal: true },
  { pattern: /^\/products\/([^/]+)\/edit$/, view: ProductFormView, modal: true, keys: ['id'] },
  { pattern: /^\/products\/([^/]+)$/, view: ProductView, tab: 'products', keys: ['id'] },
  { pattern: /^\/stores$/, view: StoresView, tab: 'stores' },
  { pattern: /^\/stores\/new$/, view: StoreFormView, modal: true },
  { pattern: /^\/stores\/([^/]+)\/edit$/, view: StoreFormView, modal: true, keys: ['id'] },
  { pattern: /^\/stores\/([^/]+)$/, view: StoreView, tab: 'stores', keys: ['id'] },
  { pattern: /^\/record$/, view: RecordFormView, modal: true },
  { pattern: /^\/records\/([^/]+)\/edit$/, view: RecordFormView, modal: true, keys: ['id'] },
  { pattern: /^\/calc$/, view: CalcView, tab: 'calc' },
  { pattern: /^\/settings$/, view: SettingsView, tab: 'settings' },
  { pattern: /^\/settings\/categories$/, view: CategoriesView, tab: 'settings' },
];

const viewRoot = document.getElementById('view');
let current = null; // { def, params, query, path, cleanup }
let slideFrom = null; // 次に描く画面を、スワイプした向きから入れる（'right' | 'left'）

// 横スワイプで行き来する順番（上の切り替え「商品・リスト・在庫」→ 下のタブの並び）
const SWIPE_ORDER = ['/', '/list', '/stock', '/stores', '/calc', '/settings'];

function match(path) {
  for (const def of ROUTES) {
    const m = def.pattern.exec(path);
    if (m) {
      const params = {};
      (def.keys || []).forEach((k, i) => { params[k] = decodeURIComponent(m[i + 1]); });
      return { def, params };
    }
  }
  return null;
}

function updateChrome(def) {
  document.body.classList.toggle('no-tabbar', !!def?.modal);
  for (const tab of document.querySelectorAll('#tabbar [data-tab]')) {
    if (def && tab.dataset.tab === def.tab) tab.setAttribute('aria-current', 'page');
    else tab.removeAttribute('aria-current');
  }
}

const ENTER_MS = 400; // 入ってくるアニメーション（0.18〜0.24秒）が終わるまで
let enterTimer = 0;

// enter: 画面を開いたときだけ、ふわっと（スワイプならその向きから）出す。
// データが変わって描き直すとき・画面の中で描き直すときは動かさない（数を変えるたびに画面全体が揺れないように）
function renderInto(def, params, query, { enter = false } = {}) {
  const el = document.createElement('div');
  el.className = 'view';
  clearTimeout(enterTimer);
  if (enter) {
    const cls = slideFrom ? `slide-from-${slideFrom}` : 'is-entering';
    el.classList.add(cls);
    enterTimer = setTimeout(() => el.classList.remove(cls), ENTER_MS);
  }
  slideFrom = null;
  viewRoot.replaceChildren(el);
  let cleanup = null;
  try {
    cleanup = def ? def.view.render(el, { params, query }) : notFound(el, 'ページが見つかりません');
  } catch (err) {
    console.error(err);
    el.innerHTML = '<div class="page"><p class="empty-title">画面を表示できませんでした</p></div>';
  }
  return typeof cleanup === 'function' ? cleanup : null;
}

function show({ path, query, scrollY }) {
  current?.cleanup?.();
  const m = match(path);
  const def = m?.def || null;
  updateChrome(def);
  const cleanup = renderInto(def, m?.params || {}, query, { enter: true });
  current = { def, params: m?.params || {}, query, path, cleanup };
  window.scrollTo(0, scrollY || 0);
}

// 描き直す前にフォーカスしていた部品を覚える（data-* などが同じ部品に戻すため）
// select は戻さない（iPhone では、フォーカスすると選ぶ画面がまた開いてしまうことがある）
function focusSnapshot(root) {
  const a = document.activeElement;
  if (!a || a === document.body || !root.contains(a) || a.tagName === 'SELECT') return null;
  const attrs = [...a.attributes].filter((x) => x.name.startsWith('data-') || x.name === 'id' || x.name === 'name');
  if (!attrs.length) return null;
  const selector = a.tagName.toLowerCase() + attrs.map((x) => `[${x.name}="${CSS.escape(x.value)}"]`).join('');
  let range = null;
  try {
    if (typeof a.selectionStart === 'number') range = [a.selectionStart, a.selectionEnd];
  } catch {
    range = null; // 選択範囲を持たない input（checkbox など）
  }
  return { selector, range };
}

function restoreFocus(root, snap) {
  if (!snap) return;
  const now = document.activeElement;
  if (now && now !== document.body && root.contains(now)) return; // 画面のほうで戻している
  const el = root.querySelector(snap.selector);
  if (!el || el.disabled) return;
  el.focus({ preventScroll: true });
  if (snap.range && typeof el.setSelectionRange === 'function') {
    try {
      el.setSelectionRange(snap.range[0], snap.range[1]);
    } catch {
      /* なにもしない */
    }
  }
}

// ---- 描き直しても、見ている行が動かないように ----
// 行には data-key（画面の中で一意）を付けておく。押した行が残っていればその行、
// なければ見えている行を上から順に探して、描き直す前と同じ高さに戻す
// （上に「少なくなっています」が出た・行が上のまとまりに移った、などでずれないように）
const ANCHOR_SELECTOR = '[data-key]';
let touched = null; // { selector, at } 最後に押した・変えた行

function keySelector(el) {
  const row = el?.closest?.(ANCHOR_SELECTOR);
  if (row) return `[data-key="${CSS.escape(row.dataset.key)}"]`;
  const ref = el?.closest?.('[data-ref]');
  return ref ? `[data-ref="${CSS.escape(ref.dataset.ref)}"]` : null;
}

function rememberTouched(e) {
  const selector = keySelector(e.target);
  touched = selector ? { selector, at: Date.now() } : null;
}

function anchorSnapshot(root) {
  const out = [];
  const bar = root.querySelector('.appbar');
  const top = bar ? bar.getBoundingClientRect().bottom : 0;
  const bottom = window.innerHeight;
  const add = (selector, el) => {
    const r = el.getBoundingClientRect();
    if (r.bottom > top && r.top < bottom && r.height > 0) out.push({ selector, top: r.top });
  };
  if (touched && Date.now() - touched.at < 2000) {
    const el = root.querySelector(touched.selector);
    if (el) add(touched.selector, el);
  }
  for (const el of root.querySelectorAll(ANCHOR_SELECTOR)) {
    const r = el.getBoundingClientRect();
    if (r.bottom <= top) continue;
    if (r.top >= bottom || out.length >= 12) break;
    add(`[data-key="${CSS.escape(el.dataset.key)}"]`, el);
  }
  return out;
}

function restoreAnchor(root, anchors) {
  for (const a of anchors) {
    const el = root.querySelector(a.selector);
    if (!el) continue;
    const dy = el.getBoundingClientRect().top - a.top;
    if (Math.abs(dy) >= 1) window.scrollBy(0, dy);
    return;
  }
}

// データが変わったら、一覧や詳細の画面は描き直す（入力フォームはそのまま）。
// 見ている位置とフォーカスはそのまま、アニメーションもなし
function rerender() {
  if (!current?.def?.view.live) return;
  const y = window.scrollY;
  const anchors = anchorSnapshot(viewRoot);
  const focus = focusSnapshot(viewRoot);
  current.cleanup?.();
  current.cleanup = renderInto(current.def, current.params, current.query);
  window.scrollTo(0, y);
  restoreAnchor(viewRoot, anchors);
  restoreFocus(viewRoot, focus);
}

// スワイプの行き先: 上の順番の隣、詳しい画面なら右スワイプで「戻る」
function swipeTarget(dir) {
  if (!current?.def || current.def.modal) return null;
  const i = SWIPE_ORDER.indexOf(current.path);
  if (i >= 0) {
    const path = SWIPE_ORDER[dir === 'next' ? i + 1 : i - 1];
    return path ? { path } : null;
  }
  return dir === 'prev' ? { back: true } : null;
}

function setupSwipeNavigation() {
  setupSwipe(viewRoot, {
    targetFor: (dir) => !!swipeTarget(dir),
    go: (dir) => {
      const t = swipeTarget(dir);
      if (!t) return;
      slideFrom = dir === 'next' ? 'right' : 'left';
      if (t.path) router.navigate(t.path, { replace: true });
      else router.back(viewRoot.querySelector('[data-action="back"]')?.dataset.fallback || '/');
    },
  });
}

function setupGlobalActions() {
  document.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-action="back"]');
    if (btn) {
      e.preventDefault();
      router.back(btn.dataset.fallback || '/');
    }
  });
  // 指で操作するとき、長押しのメニュー（Android など）を出さない。入力欄と、大きく見ている写真はそのまま
  // （iPhone の長押しメニューは CSS の -webkit-touch-callout で止めている）
  document.addEventListener('contextmenu', (e) => {
    if (!matchMedia('(pointer: coarse)').matches) return;
    if (e.target.closest?.('input, textarea, select, [contenteditable="true"], .photo-viewer img')) return;
    e.preventDefault();
  });
}

function setupServiceWorker() {
  if (!('serviceWorker' in navigator) || location.protocol === 'file:') return;
  // 「更新」を押したときだけ読み込み直す
  // （初めて開いたときも Service Worker がページを受け持つ瞬間にこのイベントが来るので、無条件に読み込み直さない）
  let reloadOnChange = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!reloadOnChange) return;
    reloadOnChange = false;
    location.reload();
  });
  const offerUpdate = (worker) => {
    toast('新しいバージョンがあります', {
      actionLabel: '更新',
      onAction: () => {
        reloadOnChange = true;
        worker.postMessage('skipWaiting');
      },
      duration: 15000,
    });
  };
  navigator.serviceWorker.register('./sw.js').then((reg) => {
    if (reg.waiting && navigator.serviceWorker.controller) offerUpdate(reg.waiting);
    reg.addEventListener('updatefound', () => {
      const worker = reg.installing;
      if (!worker) return;
      worker.addEventListener('statechange', () => {
        if (worker.state === 'installed' && navigator.serviceWorker.controller) offerUpdate(worker);
      });
    });
    // ホーム画面のアプリは開きっぱなしになりがちなので、戻ってきたときに更新を確認
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') reg.update().catch(() => {});
    });
  }).catch((err) => console.warn('Service Worker を登録できませんでした', err));
}

function main() {
  state.init();
  state.subscribe(rerender);
  for (const type of ['click', 'change']) viewRoot.addEventListener(type, rememberTouched, { capture: true, passive: true });
  setupGlobalActions();
  setupSwipeNavigation();
  // ホーム画面のアプリでは、ブラウザの履歴を増やさない（iPhone の左端スワイプの「戻る」がアプリのスワイプとぶつからないように）
  router.start(show, { memory: isStandalone() });
  setupServiceWorker();
  // どの商品にも使われていない写真を掃除（起動を邪魔しないよう少し後で）
  setTimeout(() => images.gcImages(), 3000);
}

main();
