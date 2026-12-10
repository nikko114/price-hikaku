// 家の在庫: 商品ごとに家にある数を記録。少なくなったものは買い物リストへ
import { html, mount, appBar, emptyState, toast, saveErrorMessage } from '../ui.js';
import { icons } from '../icons.js';
import * as state from '../state.js';
import * as images from '../images.js';
import { matchScore } from '../search.js';
import { relativeDay, todayStr } from '../format.js';
import { isTracked, isLow, stockUnitOf, fmtStock } from '../stock.js';
import { thumb, productsTabs } from './common.js';

const ui = { query: '', refocus: false };

export function stockStepper(p) {
  const unit = stockUnitOf(p);
  return html`<span class="stepper">
    <button type="button" class="icon-btn" data-stock-dec="${p.id}" aria-label="${p.name}を1${unit}減らす">−</button>
    <button type="button" class="stock-count" data-stock-set="${p.id}" aria-label="${p.name}の在庫 ${fmtStock(p.stock)}${unit}（タップして数を入力）">
      <strong>${fmtStock(p.stock)}</strong><span class="stock-unit">${unit}</span>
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
    const input = window.prompt(`${p.name}は、家にいくつありますか？（${stockUnitOf(p)}）`, fmtStock(p.stock));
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
  return html`<li class="stock-row${low ? ' is-low' : ''}">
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

function suggestHtml() {
  const q = ui.query.trim();
  if (!q) return '';
  const found = state
    .products()
    .filter((p) => !isTracked(p))
    .map((p) => ({ p, score: matchScore(q, p.name) }))
    .filter((x) => x.score >= 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 6);
  if (!found.length) return html`<li class="suggest-label">在庫を記録していない商品に「${q}」はありません</li>`;
  return found.map(({ p }) => html`<li><button type="button" class="row suggest-row" data-track="${p.id}">
    ${thumb(p)}<span class="row-main"><span class="row-title">${p.name}</span>${p.category ? html`<span class="row-sub">${p.category}</span>` : ''}</span>${icons.plus}
  </button></li>`);
}

export default {
  live: true,
  render(el) {
    const today = todayStr();
    const tracked = state.products().filter(isTracked).sort((a, b) => a.name.localeCompare(b.name, 'ja'));
    const low = tracked.filter(isLow);
    const rest = tracked.filter((p) => !isLow(p));
    const lowNotInList = low.filter((p) => !state.listItemOfProduct(p.id));

    mount(el, html`
      ${appBar({ title: '家の在庫', large: true })}
      <div class="page">
        ${productsTabs('stock')}
        <div class="card add-box">
          <div class="field">
            <label class="search is-boxed">
              ${icons.plus}
              <input type="search" data-ref="q" value="${ui.query}" placeholder="在庫を記録する商品をさがす" autocomplete="off" enterkeyhint="done" aria-label="在庫を記録する商品をさがす">
            </label>
          </div>
          <ul class="list suggest" data-ref="suggest">${suggestHtml()}</ul>
        </div>
        ${tracked.length
          ? html`
            ${low.length
              ? html`<section class="section">
                  <div class="section-head">
                    <h2 class="section-title">🔻 少なくなっているもの（${low.length}）</h2>
                    ${lowNotInList.length > 1 ? html`<button type="button" class="link-btn is-small" data-act="list-all-low">まとめてリストへ</button>` : ''}
                  </div>
                  <ul class="card list">${low.map((p) => rowHtml(p, today))}</ul>
                </section>`
              : ''}
            ${rest.length
              ? html`<section class="section">
                  <h2 class="section-title">在庫（${rest.length}）</h2>
                  <ul class="card list">${rest.map((p) => rowHtml(p, today))}</ul>
                </section>`
              : ''}
            <p class="section-note">＋−で数を変えられます。数字をタップすると直接入れられます。「これ以下で知らせる」は商品ページで決められます。</p>`
          : emptyState({
              emoji: '🏠',
              title: 'まだ在庫を記録している商品はありません',
              text: '上の欄から商品を選ぶか、商品ページの「家の在庫を記録する」から始められます。',
            })}
      </div>`);
    images.hydrate(el);
    if (ui.refocus) {
      ui.refocus = false;
      el.querySelector('[data-ref="q"]').focus({ preventScroll: true });
    }

    el.addEventListener('input', (e) => {
      if (e.target.dataset.ref !== 'q') return;
      ui.query = e.target.value;
      const box = el.querySelector('[data-ref="suggest"]');
      mount(box, suggestHtml());
      images.hydrate(box);
    });

    el.addEventListener('click', (e) => {
      if (handleStockClick(e)) return;
      const track = e.target.closest('[data-track]');
      if (track) {
        ui.query = '';
        ui.refocus = true;
        try {
          state.setStock(track.dataset.track, 0);
        } catch (err) {
          toast(saveErrorMessage(err));
        }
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
          for (const p of state.products().filter(isLow)) state.addToList({ productId: p.id });
          toast('少なくなっているものを買い物リストに入れました');
        } catch (err) {
          toast(saveErrorMessage(err));
        }
      }
    });
  },
};
