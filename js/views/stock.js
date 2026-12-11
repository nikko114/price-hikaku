// 家の在庫: 全部の商品を商品の並び順で並べる（0 のものも）。＋−で数を変える。一覧に出さない商品も選べる
import { html, mount, appBar, emptyState, toast, saveErrorMessage } from '../ui.js';
import { icons } from '../icons.js';
import * as state from '../state.js';
import * as images from '../images.js';
import { matches } from '../search.js';
import { relativeDay, todayStr } from '../format.js';
import { isLow, isStockShown, stockOf, stockUnitOf, fmtStock } from '../stock.js';
import { thumb, productsTabs, allSummaries, summaryMap, sortSelect, saveProductSort, sortProducts } from './common.js';

// 画面を作り直しても残すもの（editing: 「一覧に出す商品」を選んでいるところ）
const ui = { query: '', editing: false };

export function stockStepper(p) {
  const unit = stockUnitOf(p);
  const n = fmtStock(stockOf(p));
  return html`<span class="stepper">
    <button type="button" class="icon-btn" data-stock-dec="${p.id}" aria-label="${p.name}を1${unit}減らす" ${stockOf(p) <= 0 ? 'disabled' : ''}>−</button>
    <button type="button" class="stock-count" data-stock-set="${p.id}" aria-label="${p.name}の在庫 ${n}${unit}（タップして数を入力）">
      <strong>${n}</strong><span class="stock-unit">${unit}</span>
    </button>
    <button type="button" class="icon-btn" data-stock-inc="${p.id}" aria-label="${p.name}を1${unit}増やす">＋</button>
  </span>`;
}

// 在庫の増減ボタン（この画面と商品ページで使う）
export function handleStockClick(e) {
  const t = e.target;
  const run = (fn) => {
    try {
      fn();
    } catch (err) {
      toast(saveErrorMessage(err));
    }
  };
  const dec = t.closest('[data-stock-dec]');
  if (dec) {
    run(() => state.adjustStock(dec.dataset.stockDec, -1));
    return true;
  }
  const inc = t.closest('[data-stock-inc]');
  if (inc) {
    run(() => state.adjustStock(inc.dataset.stockInc, 1));
    return true;
  }
  const set = t.closest('[data-stock-set]');
  if (set) {
    const p = state.product(set.dataset.stockSet);
    if (!p) return true;
    const input = window.prompt(`${p.name}は、家にいくつありますか？（${stockUnitOf(p)}）`, fmtStock(stockOf(p)));
    if (input == null) return true;
    const n = Number(String(input).normalize('NFKC').trim());
    if (!Number.isFinite(n) || n < 0) toast('0以上の数を入れてください');
    else run(() => state.setStock(p.id, n));
    return true;
  }
  return false;
}

// 「今日更新」「3日前に更新」
function updatedText(rel) {
  return /^(今日|昨日)$/.test(rel) ? `${rel}更新` : `${rel}に更新`;
}

function rowHtml(p, today) {
  const low = isLow(p);
  const unit = stockUnitOf(p);
  const inList = !!state.listItemOfProduct(p.id);
  const sub = [
    Number.isFinite(p.stockMin) ? `${fmtStock(p.stockMin)}${unit}以下で知らせる` : '',
    p.stockUpdatedAt ? updatedText(relativeDay(todayStr(new Date(p.stockUpdatedAt)), today)) : '',
  ].filter(Boolean).join(' ・ ');
  return html`<li class="stock-row${low ? ' is-low' : ''}" data-key="stock:${p.id}">
    ${thumb(p)}
    <span class="row-main is-wrap">
      <a class="row-title stock-link" href="#/products/${p.id}">${p.name}</a>
      ${sub ? html`<span class="row-sub">${sub}</span>` : ''}
      ${low
        ? inList
          ? html`<span class="row-meta">✓ リストに入っています</span>`
          : html`<button type="button" class="link-btn is-small stock-list-btn" data-stock-list="${p.id}">🛒 買い物リストに入れる</button>`
        : ''}
    </span>
    ${stockStepper(p)}
  </li>`;
}

// 「編集」中: 一覧に出すかどうかのスイッチ
function editRowHtml(p) {
  const shown = isStockShown(p);
  return html`<li class="stock-row${shown ? '' : ' is-hidden'}" data-key="show:${p.id}">
    ${thumb(p)}
    <label class="row-main stock-show" for="show-${p.id}">
      <span class="row-title">${p.name}</span>
      <span class="row-sub">${shown ? `在庫 ${fmtStock(stockOf(p))}${stockUnitOf(p)}` : '一覧に出していません'}</span>
    </label>
    <input id="show-${p.id}" type="checkbox" class="switch" data-show="${p.id}" ${shown ? 'checked' : ''} aria-label="${p.name}を在庫の一覧に出す">
  </li>`;
}

function lowNotice(low) {
  if (!low.length) return '';
  const notInList = low.filter((p) => !state.listItemOfProduct(p.id));
  return html`<div class="notice is-warn">
    <p class="notice-title">🔻 少なくなっているもの（${low.length}）</p>
    <p class="notice-text">${low.slice(0, 6).map((p) => `${p.name}（あと${fmtStock(stockOf(p))}${stockUnitOf(p)}）`).join('、')}${low.length > 6 ? ' ほか' : ''}</p>
    <div class="notice-actions">
      ${notInList.length
        ? html`<button type="button" class="btn is-small is-primary" data-act="list-all-low">${notInList.length < low.length ? `残りの${notInList.length}品を` : ''}買い物リストに入れる</button>`
        : html`<span class="notice-done">✓ 買い物リストに入っています</span>`}
    </div>
  </div>`;
}

export default {
  live: true,
  render(el) {
    const today = todayStr();
    const all = sortProducts(state.products(), summaryMap(allSummaries()));
    const shown = all.filter(isStockShown);
    const hiddenCount = all.length - shown.length;
    if (!all.length) ui.editing = false;

    function rowsHtml() {
      const q = ui.query.trim();
      const list = (ui.editing ? all : shown).filter((p) => matches(q, p.name, p.category, p.memo));
      if (!list.length) {
        if (q) return html`<p class="list-hint">「${q}」に合う商品はありません</p>`;
        return html`<p class="list-hint">在庫の一覧に出している商品はありません。右上の「編集」で選べます。</p>`;
      }
      return html`<ul class="card list">${list.map((p) => (ui.editing ? editRowHtml(p) : rowHtml(p, today)))}</ul>`;
    }

    function drawRows() {
      const box = el.querySelector('[data-ref="rows"]');
      if (!box) return;
      mount(box, rowsHtml());
      images.hydrate(box);
    }

    function draw() {
      const right = all.length
        ? html`<button type="button" class="appbar-btn${ui.editing ? ' is-strong' : ''}" data-act="edit" aria-pressed="${String(ui.editing)}">${ui.editing ? '完了' : '編集'}</button>`
        : null;
      mount(el, html`
        ${appBar({ title: '家の在庫', center: productsTabs('stock'), right })}
        <div class="page">
          ${all.length
            ? html`
              ${ui.editing
                ? html`<div class="notice"><p class="notice-text">在庫の一覧に出す商品を選んでください。出さない商品は「少ない」の知らせも出ません。数はそのまま残ります。</p></div>`
                : lowNotice(shown.filter(isLow))}
              <div class="toolbar">
                <label class="search">
                  ${icons.search}
                  <input type="search" data-ref="q" value="${ui.query}" placeholder="商品をさがす" autocomplete="off" enterkeyhint="search" aria-label="商品をさがす">
                </label>
                ${sortSelect()}
              </div>
              <div class="stock-rows" data-ref="rows"></div>
              ${ui.editing
                ? ''
                : html`<p class="section-note">＋−で数を変えられます。数字をタップすると直接入れられます。「これ以下で知らせる」は商品ページで決められます。${hiddenCount ? `一覧に出していない商品が${hiddenCount}品あります（右上の「編集」で変えられます）。` : ''}</p>`}`
            : emptyState({
                emoji: '🏠',
                title: 'まだ商品がありません',
                text: '商品を登録すると、ここに全部並びます。家にある数を＋−で記録しておくと、少なくなったときに知らせます。',
                action: html`<a class="btn is-primary" href="#/products/new">${icons.plus}<span>商品を追加</span></a>`,
              })}
        </div>`);
      drawRows();
    }
    draw();

    el.addEventListener('input', (e) => {
      if (e.target.dataset.ref !== 'q') return;
      ui.query = e.target.value;
      drawRows();
    });

    el.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && e.target.dataset.ref === 'q') e.target.blur();
    });

    el.addEventListener('change', (e) => {
      if (e.target.dataset.ref === 'sort') {
        saveProductSort(e.target.value);
        return;
      }
      const sw = e.target.closest('[data-show]');
      if (sw) {
        try {
          state.setStockHidden(sw.dataset.show, !sw.checked);
        } catch (err) {
          toast(saveErrorMessage(err));
        }
      }
    });

    el.addEventListener('click', (e) => {
      if (handleStockClick(e)) return;
      if (e.target.closest('[data-act="edit"]')) {
        ui.editing = !ui.editing;
        draw();
        return;
      }
      const toList = e.target.closest('[data-stock-list]');
      if (toList) {
        try {
          state.addToList({ productId: toList.dataset.stockList });
          toast('買い物リストに入れました');
        } catch (err) {
          toast(saveErrorMessage(err));
        }
        return;
      }
      if (e.target.closest('[data-act="list-all-low"]')) {
        try {
          for (const p of state.products().filter((x) => isLow(x) && !state.listItemOfProduct(x.id))) state.addToList({ productId: p.id });
          toast('少なくなっているものを買い物リストに入れました');
        } catch (err) {
          toast(saveErrorMessage(err));
        }
      }
    });
  },
};
