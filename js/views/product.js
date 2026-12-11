// 商品ページ: お店ランキングと記録
import { html, mount, appBar, backButton, emptyState, toast, saveErrorMessage } from '../ui.js';
import * as router from '../router.js';
import { icons } from '../icons.js';
import * as state from '../state.js';
import * as images from '../images.js';
import { summarize } from '../compare.js';
import { barcodeEntries, barcodeEntry, sizeText, recordSizeKey } from '../sizes.js';
import {
  todayStr, fmtDate, relativeDay, fmtAmount, fmtPrice, perText, diffAmountText, fmtPercent, unitPriceText, fmtYen, fmtQty,
} from '../format.js';
import { compareUnitText, UNIT_TYPES, qtyPerYen, baseUnitLabel } from '../units.js';
import { thumb, priceTag, segmented, pressSeg, notFound, storeName, openPhoto } from './common.js';
import { lineChart, assignSlots, dateToMs, tickDecimals } from '../chart.js';
import { isStockShown, isLow, stockUnitOf } from '../stock.js';
import { stockStepper, handleStockClick } from './stock.js';

// 家の在庫（一覧に出さない設定の商品は、出すスイッチだけ）
function stockCardHtml(product) {
  const showSwitch = html`<div class="field field-inline">
    <label class="field-label" for="stock-show">${isStockShown(product) ? '在庫の一覧に出す' : '🏠 家の在庫の一覧に出す'}</label>
    <input id="stock-show" type="checkbox" class="switch" data-ref="stockShow" ${isStockShown(product) ? 'checked' : ''}>
  </div>`;
  if (!isStockShown(product)) {
    return html`<section class="section" data-key="stock-card"><div class="card stock-card">${showSwitch}</div></section>`;
  }
  const unit = stockUnitOf(product);
  const low = isLow(product);
  return html`<section class="section" data-key="stock-card">
    <div class="card stock-card${low ? ' is-low' : ''}">
      <div class="field field-inline">
        <span class="field-label">🏠 家にある${low ? html` <span class="badge is-warn">少ない</span>` : ''}</span>
        ${stockStepper(product)}
      </div>
      <div class="field field-inline">
        <label class="field-label" for="stock-min">これ以下で知らせる</label>
        <select id="stock-min" class="input select is-short" data-ref="stockMin">
          <option value="">知らせない</option>
          ${[0, 1, 2, 3, 4, 5, 6, 8, 10, 12].map((n) => html`<option value="${n}" ${product.stockMin === n ? 'selected' : ''}>${n}${unit}以下</option>`)}
        </select>
      </div>
      ${showSwitch}
    </div>
  </section>`;
}

// 価格推移の期間（画面を作り直しても残す）
// size … 見ているサイズ（JAN。'' はバーコードで分けられないもの、null はすべて）。
//        開き直したら（query が変わったら）すべてに戻す。?size=JAN で開くとそのサイズ
const ui = { period: 'all', size: null, sizeQuery: null };
const PERIODS = [
  ['3m', '3ヶ月', 92],
  ['6m', '半年', 183],
  ['1y', '1年', 366],
  ['all', '全期間', null],
];

// 表示に使う値（円/量 なら単価、量/円 なら 100円で買える量）
function metric(u, product, mode) {
  return mode === 'qtyPerYen' ? qtyPerYen(u, product.compareAmount) : u;
}

// サイズの選択肢（記録のあるサイズ。2つ以上あるときだけチップを出す）
function sizeOptions(product, priced) {
  const map = new Map();
  for (const x of priced) {
    const key = recordSizeKey(x.record, product);
    const o = map.get(key);
    if (o) o.count += 1;
    else map.set(key, { key, count: 1, latest: x.record });
  }
  const order = barcodeEntries(product).map((e) => e.code);
  const rank = (k) => (k === '' ? 1e9 : order.includes(k) ? order.indexOf(k) : 1e6);
  return [...map.values()]
    .sort((a, b) => rank(a.key) - rank(b.key))
    .map((o) => ({ ...o, text: sizeName(product, o.key, o.latest) }));
}

// サイズの名前（「詰め替え 360ml」。登録がなければ記録の内容量）
function sizeName(product, key, latest) {
  if (key === '') return 'その他';
  const t = sizeText(barcodeEntry(product, key));
  return t || (latest ? fmtAmount(latest) : `…${key.slice(-4)}`);
}

function rankingHtml(sum, product, mode, today, sizeLabel = null) {
  if (!sum.stores.length) {
    return emptyState({
      emoji: '📝',
      title: 'まだ記録がありません',
      text: 'お店で見た値段を記録すると、ここにお店ごとのランキングが出ます。',
    });
  }
  const best = sum.best;
  // 棒の長さ＝表示している値（0 から）。いちばん長いものを 100%
  const maxMetric = Math.max(...sum.stores.map((s) => metric(s.rankPrice, product, mode)));
  return html`<ol class="card list">
    ${sum.stores.map((s, i) => {
      const diff = s.rankPrice - best.rankPrice;
      const width = Math.max(2, (metric(s.rankPrice, product, mode) / maxMetric) * 100);
      return html`<li data-key="rank:${s.storeId}"><a class="row rank-row" href="#/stores/${s.storeId}">
        <span class="rank-no ${i === 0 ? 'is-first' : ''}">${i + 1}</span>
        <span class="row-main">
          <span class="row-title">${storeName(s.storeId)}</span>
          ${sizeLabel ? html`<span class="row-size"><span class="size-tag">${sizeLabel(s.sizeKey, s.ref.record)}</span></span>` : ''}
          <span class="row-sub">${fmtDate(s.ref.record.date, today)}（${relativeDay(s.ref.record.date, today)}）
            ${i === 0 ? html`<span class="badge is-best">最安</span>` : ''}
            ${s.saleOnly ? html`<span class="badge is-sale">特売</span>` : ''}
            ${s.stale ? html`<span class="badge is-stale">古い</span>` : ''}
          </span>
          ${s.recentSale ? html`<span class="row-meta">特売 ${unitPriceText(s.recentSale.unitPrice, product, mode).value}（${fmtDate(s.recentSale.record.date, today)}）</span>` : ''}
          ${sum.stores.length > 1 ? html`<span class="rank-bar" aria-hidden="true"><span class="rank-bar-fill${i === 0 ? ' is-best' : ''}" style="width:${width.toFixed(1)}%"></span></span>` : ''}
        </span>
        <span class="row-end">
          ${priceTag(s.rankPrice, product, mode)}
          ${i > 0 && diff > 1e-9 ? html`<span class="diff">${mode === 'qtyPerYen' ? '−' : '+'}${diffAmountText(s.rankPrice, best.rankPrice, product, mode)}（${fmtPercent(diff / best.rankPrice)}高い）</span>` : ''}
        </span>
      </a></li>`;
    })}
  </ol>
  ${sum.allTimeMin
    ? html`<p class="footnote">過去最安 <strong>${unitPriceText(sum.allTimeMin.unitPrice, product, mode).long}</strong>（${storeName(sum.allTimeMin.record.storeId)}・${fmtDate(sum.allTimeMin.record.date, today)}${sum.allTimeMin.record.isSale ? '・特売' : ''}）</p>`
    : ''}`;
}

function recordsHtml(sum, product, mode, today, showLabel = false) {
  if (!sum.priced.length) return '';
  const labelOf = (r) => (showLabel ? barcodeEntry(product, recordSizeKey(r, product))?.label || '' : '');
  return html`<section class="section">
    <h2 class="section-title">記録（${sum.priced.length}件）</h2>
    <ul class="card list">
      ${sum.priced.map(({ record: r, unitPrice: u }) => html`<li data-key="record:${r.id}"><a class="row record-row" href="#/records/${r.id}/edit">
        <span class="record-date">${fmtDate(r.date, today)}</span>
        <span class="row-main">
          <span class="row-title">${storeName(r.storeId)}</span>
          <span class="row-sub">${labelOf(r) ? `${labelOf(r)} ` : ''}${fmtAmount(r)} ・ ${fmtPrice(r.price)}${r.taxIncluded ? '' : '（税抜）'}
            ${r.isSale ? html`<span class="badge is-sale">特売</span>` : ''}
            ${r.bought ? html`<span class="badge is-bought">🛒 買った${Number(r.boughtCount) > 1 ? `×${r.boughtCount}` : ''}</span>` : ''}</span>
          ${r.note ? html`<span class="row-meta">${r.note}</span>` : ''}
        </span>
        <span class="row-end">${priceTag(u, product, mode)}${r.photoId ? html`<span class="photo-mark" role="img" aria-label="写真あり">🧾</span>` : ''}</span>
      </a></li>`)}
    </ul>
  </section>`;
}

export default {
  live: true,
  render(el, { params, query }) {
    const product = state.product(params.id);
    if (!product) return notFound(el, '商品が見つかりません');
    const settings = state.settings();
    const mode = settings.priceDisplay;
    const today = todayStr();
    const records = state.recordsOfProduct(product.id);
    const opts = { today, staleDays: settings.staleDays };
    const all = summarize(product, records, opts);
    const typeLabel = UNIT_TYPES[product.unitType]?.label || '';

    // ---- サイズ（JAN 違い）----
    if (ui.sizeQuery !== query) {
      ui.sizeQuery = query;
      ui.size = query.size != null ? query.size : null;
    }
    // 描き直し（サイズを切り替えたときは、この画面の中だけ描き直す）
    let sizes, multiSize, picked, sum;
    let chart = null;
    function draw() {
      sizes = sizeOptions(product, all.priced);
      multiSize = sizes.length >= 2;
      if (!multiSize || !sizes.some((o) => o.key === ui.size)) ui.size = null;
      picked = ui.size == null ? null : sizes.find((o) => o.key === ui.size);
      sum = picked ? summarize(product, records.filter((r) => recordSizeKey(r, product) === picked.key), opts) : all;
      const sizeLabel = multiSize && !picked ? (key, r) => sizeName(product, key, r) : null;
      const rankingNote = picked
        ? `${picked.text}の、各お店の最新の通常価格（特売を除く）で比べています`
        : multiSize
          ? '各お店の最新の通常価格（特売を除く）で比べています。サイズ違いは、そのお店でいちばん割安なサイズで比べます'
          : '各お店の最新の通常価格（特売を除く）で比べています';

      mount(el, html`
        ${appBar({
          title: product.name,
          left: backButton('/'),
          right: html`<a class="appbar-btn" href="#/products/${product.id}/edit">編集</a>`,
        })}
        <div class="page">
          <div class="product-head">
            ${product.imageId ? html`<button type="button" class="hero-btn" data-act="view-photo" aria-label="写真を大きく見る">${thumb(product, { size: 'is-hero' })}</button>` : ''}
            <div class="product-meta">
              <h2 class="product-name">${product.name}</h2>
              <p class="product-tags">
                ${product.category ? html`<span class="tag">${product.category}</span>` : ''}
                <span class="tag">${perText(product)}で比較</span>
                <span class="tag">${typeLabel}</span>
                <span class="tag">税${product.taxRate}%</span>
              </p>
              ${product.memo ? html`<p class="product-memo">${product.memo}</p>` : ''}
              ${barcodeEntries(product).length
                ? html`<p class="jan-line">${barcodeEntries(product).map((e) => html`<span class="jan-code">${icons.barcode}${e.code}${sizeText(e) ? html`<span class="jan-size">${sizeText(e)}</span>` : ''}</span>`)}</p>`
                : ''}
            </div>
          </div>

          ${stockCardHtml(product)}

          <section class="section">
            <div class="section-head">
              <h2 class="section-title">お店ランキング</h2>
              ${segmented('mode', [['yenPerQty', `${compareUnitText(product.unitType, product.compareAmount, product.countLabel)}あたり`], ['qtyPerYen', '100円で']], mode, { label: '単価の表示', small: true })}
            </div>
            ${multiSize
              ? html`<div class="chips is-tight size-chips" role="group" aria-label="サイズ">
                  <button type="button" class="chip" data-size="*" aria-pressed="${String(!picked)}">すべてのサイズ</button>
                  ${sizes.map((o) => html`<button type="button" class="chip" data-size="${o.key}" aria-pressed="${String(picked?.key === o.key)}">${o.text}</button>`)}
                </div>`
              : ''}
            <p class="section-note">${rankingNote}</p>
            ${rankingHtml(sum, product, mode, today, sizeLabel)}
          </section>

          <div class="actions">
            <a class="btn is-primary is-block" href="#/record?product=${product.id}">${icons.plus}<span>この商品の価格を記録</span></a>
            ${state.listItemOfProduct(product.id)
              ? html`<button type="button" class="btn is-block" data-act="list-remove">✓ 買い物リストに入っています（外す）</button>`
              : html`<button type="button" class="btn is-block" data-act="list-add">🛒 買い物リストに入れる</button>`}
          </div>

          ${sum.priced.length >= 2
            ? html`<section class="section">
                <div class="section-head">
                  <h2 class="section-title">価格の推移（${mode === 'qtyPerYen' ? '100円で買える量' : `${perText(product)}の値段`}）</h2>
                </div>
                <div class="chips is-tight" role="group" aria-label="期間">
                  ${PERIODS.map(([v, label]) => html`<button type="button" class="chip" data-period="${v}" aria-pressed="${String(ui.period === v)}">${label}</button>`)}
                </div>
                <div class="card chart-card"><div data-ref="trend"></div></div>
                <p class="section-note">○ は特売。グラフをなぞると、その日の値段が上に出ます。</p>
              </section>`
            : ''}

          ${recordsHtml(sum, product, mode, today, multiSize)}
        </div>`);

      images.hydrate(el);
      drawTrend();
    }
    draw();

    // ---- 価格の推移 ----
    function drawTrend() {
      const box = el.querySelector('[data-ref="trend"]');
      if (!box) return;
      chart?.destroy();
      const period = PERIODS.find(([v]) => v === ui.period) || PERIODS[PERIODS.length - 1];
      const todayMs = dateToMs(today);
      const from = period[2] ? todayMs - period[2] * 86400000 : null;
      // 色は「この商品で先に記録したお店」から順に固定（期間を変えても変わらない）
      const chrono = [...sum.priced].sort((a, b) => a.record.date.localeCompare(b.record.date) || (a.record.createdAt || '').localeCompare(b.record.createdAt || ''));
      const slots = assignSlots(chrono.map((x) => x.record.storeId));
      const byStore = new Map();
      for (const { record: r, unitPrice: u } of chrono) {
        const x = dateToMs(r.date);
        if (from != null && x < from) continue;
        if (!byStore.has(r.storeId)) byStore.set(r.storeId, { key: r.storeId, name: storeName(r.storeId), slot: slots.get(r.storeId), points: [] });
        byStore.get(r.storeId).points.push({
          x,
          y: metric(u, product, mode),
          sale: !!r.isSale,
          detail: `${multiSize && !picked ? `${sizeName(product, recordSizeKey(r, product), r)} ` : fmtAmount(r) + ' '}${fmtPrice(r.price)}${r.taxIncluded ? '' : '（税抜）'}`,
        });
      }
      const series = [...byStore.values()].sort((a, b) => (a.slot || 99) - (b.slot || 99));
      const first = chrono.length ? dateToMs(chrono[0].record.date) : todayMs;
      const unit = baseUnitLabel(product.unitType, product.countLabel);
      const cmp = compareUnitText(product.unitType, product.compareAmount, product.countLabel);
      chart = lineChart(box, {
        series,
        xMin: from != null ? Math.max(from, Math.min(first, todayMs)) : first,
        xMax: todayMs,
        label: `${product.name}の${mode === 'qtyPerYen' ? '100円で買える量' : `${cmp}あたりの値段`}の推移（${series.length}店）`,
        yFormat: (v, step) => {
          const n = v.toLocaleString('ja-JP', { minimumFractionDigits: tickDecimals(step), maximumFractionDigits: tickDecimals(step) });
          return mode === 'qtyPerYen' ? `${n}${unit}` : `¥${n}`;
        },
        valueFormat: (v) => (mode === 'qtyPerYen' ? `100円で ${fmtQty(v, product.unitType, product.countLabel)}` : `${fmtYen(v)}/${cmp}`),
        hint: series.length === 1 ? `${series[0].name}の記録です。グラフをタップすると、その日の値段が出ます` : undefined,
      });
    }

    el.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-seg="mode"] button');
      if (btn) {
        const v = pressSeg(btn);
        if (v && v !== state.settings().priceDisplay) state.updateSettings({ priceDisplay: v });
        return;
      }
      if (handleStockClick(e)) return;
      const act = e.target.closest('[data-act]')?.dataset.act;
      if (act === 'view-photo') {
        openPhoto({ id: product.imageId, label: product.name });
        return;
      }
      if (act === 'list-add') {
        try {
          state.addToList({ productId: product.id });
          toast('買い物リストに入れました', { actionLabel: 'リストを見る', onAction: () => router.navigate('/list') });
        } catch (err) {
          toast(saveErrorMessage(err));
        }
        return;
      }
      if (act === 'list-remove') {
        const item = state.listItemOfProduct(product.id);
        if (!item) return;
        try {
          const undo = state.removeListItem(item.id);
          toast('買い物リストから外しました', { actionLabel: '元に戻す', onAction: () => undo() });
        } catch (err) {
          toast(saveErrorMessage(err));
        }
        return;
      }
      const sizeChip = e.target.closest('[data-size]');
      if (sizeChip) {
        const key = sizeChip.dataset.size === '*' ? null : sizeChip.dataset.size;
        if (key === ui.size) return;
        ui.size = key;
        draw();
        return;
      }
      const chip = e.target.closest('[data-period]');
      if (chip) {
        ui.period = chip.dataset.period;
        for (const c of el.querySelectorAll('[data-period]')) c.setAttribute('aria-pressed', String(c === chip));
        drawTrend();
      }
    });

    el.addEventListener('change', (e) => {
      const ref = e.target.dataset.ref;
      if (ref !== 'stockMin' && ref !== 'stockShow') return;
      try {
        if (ref === 'stockMin') state.setStockMin(product.id, e.target.value === '' ? null : Number(e.target.value));
        else state.setStockHidden(product.id, !e.target.checked);
      } catch (err) {
        toast(saveErrorMessage(err));
      }
    });

    return () => chart?.destroy();
  },
};
