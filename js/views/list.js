// 買い物リスト: 全部の商品を並べておき、＋で買う数を入れたものを上の「買うもの」（最安のお店ごと）に出す。買ったらチェック
import { html, mount, appBar, emptyState, toast, saveErrorMessage } from '../ui.js';
import { icons } from '../icons.js';
import * as state from '../state.js';
import * as images from '../images.js';
import * as geo from '../geo.js';
import { groupShoppingList, listQtyOf } from '../shopping.js';
import { matches, matchScore } from '../search.js';
import { todayStr, fmtDate, fmtAmount, fmtPrice, unitPriceText, diffAmountText } from '../format.js';
import { thumb, storeName, productsTabs, allSummaries, summaryMap, productSort, sortSelect, saveProductSort, sortProducts } from './common.js';
import { productComparator } from '../sorting.js';
import { canAutoLocate } from './location.js';
import { isLow, stockOf, stockUnitOf, fmtStock } from '../stock.js';
import { barcodeEntry, recordSizeKey } from '../sizes.js';

// 画面を作り直しても残すもの
const ui = { query: '', refocus: false, hereStoreId: null };

// 在庫が少ないのに、まだリストに入っていないもの
function lowStockHint() {
  const low = state.products().filter((p) => isLow(p) && !state.listItemOfProduct(p.id));
  if (!low.length) return '';
  return html`<div class="notice">
    <p class="notice-title">🏠 家の在庫が少ないもの（${low.length}）</p>
    <p class="notice-text">${low.slice(0, 5).map((p) => `${p.name}（あと${fmtStock(stockOf(p))}${stockUnitOf(p)}）`).join('、')}${low.length > 5 ? ' ほか' : ''}</p>
    <div class="notice-actions"><button type="button" class="btn is-small is-primary" data-act="add-low">リストに入れる</button></div>
  </div>`;
}

// 買う数（1 のときの − は「外す」）
function qtyStepper(item, name) {
  const q = listQtyOf(item);
  return html`<span class="stepper qty-stepper">
    <button type="button" class="icon-btn" data-qty-dec="${item.id}" aria-label="${q <= 1 ? `${name}をリストから外す` : `${name}を1つ減らす`}">${q <= 1 ? icons.trash : '−'}</button>
    <span class="qty-count" aria-label="買う数 ${q}">${q}</span>
    <button type="button" class="icon-btn" data-qty-inc="${item.id}" aria-label="${name}を1つ増やす" ${q >= state.MAX_LIST_QTY ? 'disabled' : ''}>＋</button>
  </span>`;
}

function subLines(entry, mode, today) {
  const { item, summary, best, here } = entry;
  const p = summary?.product || null;
  if (!p) return { sub: item.productId ? '' : 'メモ', hereLine: '' };
  if (!best) return { sub: 'まだ値段の記録がありません', hereLine: '' };
  const r = best.ref.record;
  const t = unitPriceText(best.rankPrice, p, mode);
  const label = barcodeEntry(p, recordSizeKey(r, p))?.label || ''; // 「詰め替え」など、どのサイズを買うと安いか
  const sub = html`${t.value}<span class="price-unit">${t.suffix}</span> ・ ${label ? `${label} ` : ''}${fmtAmount(r)} ${fmtPrice(r.price)} ・ ${fmtDate(r.date, today)}${best.stale ? html` <span class="badge is-stale">古い</span>` : ''}`;
  let hereLine = '';
  if (here && here.storeId !== best.storeId) {
    const d = diffAmountText(here.rankPrice, best.rankPrice, p, mode);
    hereLine = html`<span class="row-meta">📍 ここ（${storeName(here.storeId)}）だと ${unitPriceText(here.rankPrice, p, mode).value}（${mode === 'qtyPerYen' ? `100円で −${d}` : `+${d}`}）</span>`;
  }
  return { sub, hereLine };
}

function itemHtml(entry, mode, today) {
  const { item, summary } = entry;
  const p = summary?.product || null;
  const name = p ? p.name : item.name;
  const done = item.checked;
  const q = listQtyOf(item);
  const { sub, hereLine } = subLines(entry, mode, today);
  const title = html`<span class="row-title">${name}${done && q > 1 ? html` <span class="qty-tag">×${q}</span>` : ''}</span>`;
  return html`<li class="list-item${done ? ' is-done' : ''}" data-key="item:${item.id}:${done ? 'done' : 'todo'}">
    <button type="button" class="check-btn" data-toggle="${item.id}" aria-pressed="${String(done)}" aria-label="${name}を${done ? '買っていないに戻す' : '買った'}"></button>
    ${p ? thumb(p) : html`<span class="thumb" data-fallback="📝" aria-hidden="true"></span>`}
    ${p
      ? html`<a class="row-main list-link" href="#/products/${p.id}">${title}<span class="row-sub">${sub}</span>${hereLine}</a>`
      : html`<span class="row-main list-link">${title}<span class="row-sub">${sub}</span></span>`}
    ${done
      ? html`${p ? html`<a class="link-btn is-small" href="#/record?product=${p.id}&bought=1${q > 1 ? `&count=${q}` : ''}${ui.hereStoreId ? `&store=${ui.hereStoreId}` : ''}">記録</a>` : ''}
          <button type="button" class="icon-btn" data-remove="${item.id}" aria-label="${name}をリストから外す">${icons.close}</button>`
      : qtyStepper(item, name)}
  </li>`;
}

// まだリストに入っていない商品（押すと買うものに入る）
function otherHtml(p, sum, mode) {
  const best = sum?.best || null;
  const t = best ? unitPriceText(best.rankPrice, p, mode) : null;
  return html`<li data-key="other:${p.id}"><button type="button" class="row suggest-row add-row" data-add-product="${p.id}" aria-label="${p.name}を買うものに入れる">
    ${thumb(p)}
    <span class="row-main is-wrap">
      <span class="row-title">${p.name}</span>
      <span class="row-sub">${best ? html`最安 ${storeName(best.storeId)} ${t.value}<span class="price-unit">${t.suffix}</span>` : 'まだ値段の記録がありません'}${isLow(p) ? html` <span class="badge is-warn">🏠 あと${fmtStock(stockOf(p))}${stockUnitOf(p)}</span>` : ''}</span>
    </span>
    <span class="add-icon" aria-hidden="true">${icons.plus}</span>
  </button></li>`;
}

export default {
  live: true,
  render(el) {
    const settings = state.settings();
    const mode = settings.priceDisplay;
    const today = todayStr();
    const sums = summaryMap(allSummaries());
    const summaryOf = (id) => sums.get(id) || null;

    // 検索欄の下（入力のたびにここだけ描き直す）
    function bodyHtml() {
      const q = ui.query.trim();
      const items = state.listItems();
      const matchItem = (x) => {
        const p = x.productId ? state.product(x.productId) : null;
        return p ? matches(q, p.name, p.category, p.memo) : matches(q, x.name);
      };
      // 買うもののまとまりの中も、商品の並び順（メモは後ろ）
      const cmp = productComparator(productSort(), (p) => sums.get(p.id)?.latest?.record || null);
      const compare = (a, b) => {
        const pa = a.summary?.product;
        const pb = b.summary?.product;
        if (pa && pb) return cmp(pa, pb);
        return pa ? -1 : pb ? 1 : 0;
      };
      const list = groupShoppingList(q ? items.filter(matchItem) : items, summaryOf, { hereStoreId: ui.hereStoreId, compare });
      const inList = new Set(items.filter((x) => x.productId).map((x) => x.productId));
      const others = sortProducts(state.products().filter((p) => !inList.has(p.id) && matches(q, p.name, p.category, p.memo)), sums);
      const offerMemo = q && !state.products().some((p) => matchScore(q, p.name) === 3) && !items.some((x) => !x.productId && matchScore(q, x.name) === 3);

      if (!state.products().length && !items.length && !q) {
        return emptyState({
          emoji: '🛒',
          title: '買い物リスト',
          text: '商品を登録すると、ここに全部並びます。＋を押すと「買うもの」に入り、どのお店で買うと安いかで分けて表示します。登録していないものは、上の欄に書いてメモとして入れられます。',
          action: html`<a class="btn is-primary" href="#/record">${icons.plus}<span>最初の記録をする</span></a>`,
        });
      }

      return html`
        ${list.groups.length
          ? html`${list.groups.map((g) => html`<section class="section">
                <div class="section-head">
                  <h2 class="section-title">${g.storeId ? `${storeName(g.storeId)} で買う` : 'お店がまだ決まらないもの'}（${g.items.length}）</h2>
                  ${g.storeId && g.storeId === ui.hereStoreId ? html`<span class="badge is-best">📍 いまここ</span>` : ''}
                </div>
                <ul class="card list">${g.items.map((e) => itemHtml(e, mode, today))}</ul>
              </section>`)}
              ${list.groups.some((g) => g.storeId) ? html`<p class="section-note">各お店の最新の通常価格で、いちばん安いお店に分けています。</p>` : ''}`
          : q
            ? ''
            : html`<p class="list-hint">買うものはまだありません。下の商品の ＋ を押すと、ここに「買うもの」として出ます。</p>`}

        ${list.done.length
          ? html`<section class="section">
              <h2 class="section-title">✓ 買ったもの（${list.done.length}）</h2>
              <ul class="card list">${list.done.map((e) => itemHtml(e, mode, today))}</ul>
              ${q
                ? ''
                : html`<div class="button-row list-actions">
                    <button type="button" class="btn is-small" data-act="uncheck-all">チェックを全部外す</button>
                    <button type="button" class="btn is-small is-danger" data-act="clear-done">買ったものを消す</button>
                  </div>`}
            </section>`
          : ''}

        ${others.length || offerMemo
          ? html`<section class="section">
              <h2 class="section-title">ほかの商品（${others.length}）</h2>
              <ul class="card list">
                ${others.map((p) => otherHtml(p, sums.get(p.id), mode))}
                ${offerMemo
                  ? html`<li><button type="button" class="row suggest-row is-new" data-act="add-memo">
                      <span class="thumb is-new" aria-hidden="true">📝</span>
                      <span class="row-main"><span class="row-title">「${q}」をメモとして入れる</span><span class="row-sub">商品として登録していないもの</span></span>
                    </button></li>`
                  : ''}
              </ul>
            </section>`
          : q && !list.groups.length && !list.done.length
            ? html`<p class="list-hint">「${q}」はリストにも商品にもありません</p>`
            : ''}`;
    }

    function drawBody() {
      const body = el.querySelector('[data-ref="body"]');
      mount(body, bodyHtml());
      images.hydrate(body);
    }

    // 画面の中身を描く（イベントは下で1回だけ付ける）
    function draw() {
      mount(el, html`
        ${appBar({ title: '買い物リスト', center: productsTabs('list') })}
        <div class="page">
          ${lowStockHint()}
          <div class="toolbar">
            <label class="search">
              ${icons.search}
              <input type="search" data-ref="q" value="${ui.query}" placeholder="さがす・メモ" autocomplete="off" enterkeyhint="done" aria-label="商品をさがす・メモを入れる">
            </label>
            ${state.products().length ? sortSelect() : ''}
          </div>
          <div data-ref="body"></div>
        </div>`);
      drawBody();
      if (ui.refocus) {
        ui.refocus = false;
        el.querySelector('[data-ref="q"]')?.focus({ preventScroll: true });
      }
    }
    draw();

    // 検索欄に入力中なら、描き直したあとも入力欄に戻す（続けて入れられるように）
    const keepFocus = () => {
      ui.refocus = document.activeElement === el.querySelector('[data-ref="q"]');
    };

    function run(fn, ok) {
      try {
        const res = fn();
        if (ok) ok(res);
      } catch (err) {
        toast(saveErrorMessage(err));
      }
    }

    function removeWithUndo(id, message = 'リストから外しました') {
      run(
        () => state.removeListItem(id),
        (undo) => toast(message, { actionLabel: '元に戻す', onAction: () => run(undo) }),
      );
    }

    function addMemo() {
      const name = ui.query.trim();
      if (!name) return;
      ui.query = '';
      ui.refocus = true;
      run(() => state.addToList({ name }));
    }

    el.addEventListener('input', (e) => {
      if (e.target.dataset.ref === 'q') {
        ui.query = e.target.value;
        drawBody();
      }
    });

    el.addEventListener('change', (e) => {
      if (e.target.dataset.ref === 'sort') saveProductSort(e.target.value);
    });

    el.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' || e.isComposing || e.keyCode === 229 || e.target.dataset.ref !== 'q') return;
      e.preventDefault();
      const q = ui.query.trim();
      if (!q) {
        e.target.blur();
        return;
      }
      // 名前がぴったりの商品なら買うものに、なければメモとして入れる（入力欄はそのままで、続けて入れられる）
      const exact = state.products().find((p) => matchScore(q, p.name) === 3);
      const memo = state.listItems().find((x) => !x.productId && matchScore(q, x.name) === 3);
      ui.query = '';
      ui.refocus = true;
      if (exact) {
        if (state.listItemOfProduct(exact.id)) draw();
        else run(() => state.addToList({ productId: exact.id }));
      } else if (memo) {
        if (memo.checked) run(() => state.toggleListItem(memo.id));
        else draw();
      } else {
        run(() => state.addToList({ name: q }));
      }
    });

    el.addEventListener('click', (e) => {
      const t = e.target;
      const add = t.closest('[data-add-product]');
      if (add) {
        keepFocus();
        return run(() => state.addToList({ productId: add.dataset.addProduct }));
      }
      const inc = t.closest('[data-qty-inc]');
      if (inc) {
        const item = state.listItems().find((x) => x.id === inc.dataset.qtyInc);
        if (item) {
          keepFocus();
          run(() => state.setListQty(item.id, listQtyOf(item) + 1));
        }
        return;
      }
      const dec = t.closest('[data-qty-dec]');
      if (dec) {
        const item = state.listItems().find((x) => x.id === dec.dataset.qtyDec);
        if (!item) return;
        keepFocus();
        if (listQtyOf(item) <= 1) removeWithUndo(item.id);
        else run(() => state.setListQty(item.id, listQtyOf(item) - 1));
        return;
      }
      const toggle = t.closest('[data-toggle]');
      if (toggle) {
        keepFocus();
        return run(() => state.toggleListItem(toggle.dataset.toggle));
      }
      const remove = t.closest('[data-remove]');
      if (remove) return removeWithUndo(remove.dataset.remove);
      const act = t.closest('[data-act]')?.dataset.act;
      if (act === 'add-memo') addMemo();
      if (act === 'add-low') {
        run(() => {
          for (const p of state.products().filter((x) => isLow(x) && !state.listItemOfProduct(x.id))) state.addToList({ productId: p.id });
        });
      }
      if (act === 'uncheck-all') run(() => state.uncheckAllList());
      if (act === 'clear-done') {
        run(
          () => state.clearCheckedList(),
          (undo) => toast('買ったものを消しました', { actionLabel: '元に戻す', onAction: () => run(undo) }),
        );
      }
    });

    // いまいるお店がわかれば、そのお店のまとまりを先頭に（位置情報が許可済みのときだけ）
    if (state.listItems().some((x) => !x.checked) && state.stores().some(geo.hasLocation)) {
      canAutoLocate().then(async (ok) => {
        if (!ok) return;
        let pos;
        try {
          pos = await geo.getPosition({ maxAgeMs: 2 * 60 * 1000 });
        } catch {
          return;
        }
        const here = geo.autoPick(geo.nearbyStores(state.stores(), pos, 300), pos, { maxDistance: 150, maxAccuracy: 150 });
        const id = here ? here.id : null;
        if (id !== ui.hereStoreId && el.isConnected) {
          ui.hereStoreId = id;
          keepFocus();
          draw();
        }
      });
    }
  },
};
