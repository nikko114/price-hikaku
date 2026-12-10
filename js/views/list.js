// 買い物リスト: 入れた商品を「どのお店で買うと最安か」で分けて表示。買ったらチェック
import { html, mount, appBar, emptyState, toast, saveErrorMessage } from '../ui.js';
import { icons } from '../icons.js';
import * as state from '../state.js';
import * as images from '../images.js';
import * as geo from '../geo.js';
import { summarize, groupBy } from '../compare.js';
import { groupShoppingList } from '../shopping.js';
import { matchScore } from '../search.js';
import { todayStr, fmtDate, fmtAmount, fmtPrice, unitPriceText, diffAmountText } from '../format.js';
import { thumb, storeName, productsTabs } from './common.js';
import { canAutoLocate } from './location.js';
import { isLow, stockUnitOf, fmtStock } from '../stock.js';

// 在庫が少ないのに、まだリストに入っていないもの
function lowStockHint() {
  const low = state.products().filter((p) => isLow(p) && !state.listItemOfProduct(p.id));
  if (!low.length) return '';
  return html`<div class="notice">
    <p class="notice-title">🏠 家の在庫が少ないもの（${low.length}）</p>
    <p class="notice-text">${low.slice(0, 5).map((p) => `${p.name}（あと${fmtStock(p.stock)}${stockUnitOf(p)}）`).join('、')}${low.length > 5 ? ' ほか' : ''}</p>
    <div class="notice-actions"><button type="button" class="btn is-small is-primary" data-act="add-low">リストに入れる</button></div>
  </div>`;
}

// 画面を作り直しても残すもの
const ui = { query: '', refocus: false, hereStoreId: null };

function itemHtml(entry, mode, today) {
  const { item, summary, best, here } = entry;
  const p = summary?.product || null;
  const name = p ? p.name : item.name;
  let sub = '';
  let hereLine = '';
  if (p && best) {
    const r = best.ref.record;
    sub = html`${unitPriceText(best.rankPrice, p, mode).value}<span class="price-unit">${unitPriceText(best.rankPrice, p, mode).suffix}</span> ・ ${fmtAmount(r)} ${fmtPrice(r.price)} ・ ${fmtDate(r.date, today)}${best.stale ? html` <span class="badge is-stale">古い</span>` : ''}`;
    if (here && here.storeId !== best.storeId) {
      const d = diffAmountText(here.rankPrice, best.rankPrice, p, mode);
      hereLine = html`<span class="row-meta">📍 ここ（${storeName(here.storeId)}）だと ${unitPriceText(here.rankPrice, p, mode).value}（${mode === 'qtyPerYen' ? `100円で −${d}` : `+${d}`}）</span>`;
    }
  } else if (p) {
    sub = 'まだ値段の記録がありません';
  } else {
    sub = 'メモ';
  }
  const done = item.checked;
  return html`<li class="list-item${done ? ' is-done' : ''}">
    <button type="button" class="check-btn" data-toggle="${item.id}" aria-pressed="${String(done)}" aria-label="${name}を${done ? '買っていないに戻す' : '買った'}"></button>
    ${p ? thumb(p) : html`<span class="thumb" data-fallback="📝" aria-hidden="true"></span>`}
    ${p
      ? html`<a class="row-main list-link" href="#/products/${p.id}"><span class="row-title">${name}</span><span class="row-sub">${sub}</span>${hereLine}</a>`
      : html`<span class="row-main list-link"><span class="row-title">${name}</span><span class="row-sub">${sub}</span></span>`}
    ${done && p
      ? html`<a class="link-btn is-small" href="#/record?product=${p.id}&bought=1${ui.hereStoreId ? `&store=${ui.hereStoreId}` : ''}">記録</a>`
      : ''}
    <button type="button" class="icon-btn" data-remove="${item.id}" aria-label="${name}をリストから外す">${icons.close}</button>
  </li>`;
}

function suggestHtml() {
  const q = ui.query.trim();
  if (!q) return '';
  const inList = new Set(state.listItems().filter((x) => !x.checked && x.productId).map((x) => x.productId));
  const found = state
    .products()
    .filter((p) => !inList.has(p.id))
    .map((p) => ({ p, score: matchScore(q, p.name) }))
    .filter((x) => x.score >= 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 6);
  const exact = state.products().some((p) => matchScore(q, p.name) === 3);
  return html`${found.map(({ p }) => html`<li><button type="button" class="row suggest-row" data-add-product="${p.id}">
      ${thumb(p)}<span class="row-main"><span class="row-title">${p.name}</span>${p.category ? html`<span class="row-sub">${p.category}</span>` : ''}</span>
      ${icons.plus}
    </button></li>`)}
    ${!exact ? html`<li><button type="button" class="row suggest-row is-new" data-act="add-memo">
      <span class="thumb is-new" aria-hidden="true">📝</span>
      <span class="row-main"><span class="row-title">「${q}」をメモとして入れる</span><span class="row-sub">値段の記録がない、ただのメモ</span></span>
    </button></li>` : ''}`;
}

export default {
  live: true,
  render(el) {
    const settings = state.settings();
    const mode = settings.priceDisplay;
    const today = todayStr();
    const groups = groupBy(state.records(), (r) => r.productId);
    const cache = new Map();
    const summaryOf = (id) => {
      if (!cache.has(id)) {
        const p = state.product(id);
        cache.set(id, p ? summarize(p, groups.get(id) || [], { today, staleDays: settings.staleDays }) : null);
      }
      return cache.get(id);
    };

    // 画面の中身だけを描く（イベントは下で1回だけ付ける）
    function draw() {
      const list = groupShoppingList(state.listItems(), summaryOf, { hereStoreId: ui.hereStoreId });
      mount(el, html`
        ${appBar({ title: '買い物リスト', large: true })}
        <div class="page">
          ${productsTabs('list')}
          ${lowStockHint()}
          <div class="card add-box">
            <div class="field">
              <label class="search is-boxed">
                ${icons.plus}
                <input type="search" data-ref="addq" value="${ui.query}" placeholder="リストに入れる商品をさがす" autocomplete="off" enterkeyhint="done" aria-label="リストに入れる商品をさがす">
              </label>
            </div>
            <ul class="list suggest" data-ref="suggest">${suggestHtml()}</ul>
          </div>

          ${list.groups.length || list.done.length
            ? html`
              ${list.groups.map((g) => html`<section class="section">
                <div class="section-head">
                  <h2 class="section-title">${g.storeId ? `${storeName(g.storeId)} で買う` : 'お店がまだ決まらないもの'}（${g.items.length}）</h2>
                  ${g.storeId && g.storeId === ui.hereStoreId ? html`<span class="badge is-best">📍 いまここ</span>` : ''}
                </div>
                <ul class="card list">${g.items.map((e) => itemHtml(e, mode, today))}</ul>
              </section>`)}
              ${list.groups.length ? html`<p class="section-note">各お店の最新の通常価格で、いちばん安いお店に分けています。</p>` : ''}
              ${list.done.length
                ? html`<section class="section">
                    <h2 class="section-title">✓ 買ったもの（${list.done.length}）</h2>
                    <ul class="card list">${list.done.map((e) => itemHtml(e, mode, today))}</ul>
                    <div class="button-row list-actions">
                      <button type="button" class="btn is-small" data-act="uncheck-all">チェックを全部外す</button>
                      <button type="button" class="btn is-small is-danger" data-act="clear-done">買ったものを消す</button>
                    </div>
                  </section>`
                : ''}`
            : emptyState({
                emoji: '🛒',
                title: '買い物リストは空です',
                text: '上の欄から商品を入れると、どのお店で買うと安いかで分けて表示します。商品ページの「買い物リストに入れる」からも入れられます。',
              })}
        </div>`);
      images.hydrate(el);
      if (ui.refocus) {
        ui.refocus = false;
        el.querySelector('[data-ref="addq"]').focus({ preventScroll: true });
      }
    }
    draw();

    function renderSuggest() {
      const box = el.querySelector('[data-ref="suggest"]');
      mount(box, suggestHtml());
      images.hydrate(box);
    }

    function run(fn, ok) {
      try {
        const undo = fn();
        if (ok) ok(undo);
      } catch (err) {
        toast(saveErrorMessage(err));
      }
    }

    function addProduct(id) {
      ui.query = '';
      ui.refocus = true; // 続けて入れられるように
      run(() => state.addToList({ productId: id }));
    }

    function addMemo() {
      const name = ui.query.trim();
      if (!name) return;
      ui.query = '';
      ui.refocus = true;
      run(() => state.addToList({ name }));
    }

    el.addEventListener('input', (e) => {
      if (e.target.dataset.ref === 'addq') {
        ui.query = e.target.value;
        renderSuggest();
      }
    });

    el.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' || e.isComposing || e.keyCode === 229 || e.target.dataset.ref !== 'addq') return;
      e.preventDefault();
      const q = ui.query.trim();
      if (!q) {
        e.target.blur();
        return;
      }
      const exact = state.products().find((p) => matchScore(q, p.name) === 3);
      if (exact) addProduct(exact.id);
      else addMemo();
    });

    el.addEventListener('click', (e) => {
      const t = e.target;
      const add = t.closest('[data-add-product]');
      if (add) return addProduct(add.dataset.addProduct);
      const toggle = t.closest('[data-toggle]');
      if (toggle) return run(() => state.toggleListItem(toggle.dataset.toggle));
      const remove = t.closest('[data-remove]');
      if (remove) {
        return run(
          () => state.removeListItem(remove.dataset.remove),
          (undo) => toast('リストから外しました', { actionLabel: '元に戻す', onAction: () => run(undo) }),
        );
      }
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
    if (state.listItems().length && state.stores().some(geo.hasLocation)) {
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
          draw();
        }
      });
    }
  },
};
