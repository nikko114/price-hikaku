// 節約メーター: 「買った」記録で、ほかのお店の平均より安く買えた（浮いた）額
import { html, mount, appBar, backButton, emptyState } from '../ui.js';
import * as state from '../state.js';
import { savingsSummary, treats, boughtCountOf, KATSUDON_YEN, CAN_COFFEE_YEN } from '../savings.js';
import { todayStr, fmtDate, fmtAmount, fmtPrice, unitPriceText } from '../format.js';
import { storeName } from './common.js';

export function fmtSaved(v) {
  const n = Math.round(Math.abs(v)).toLocaleString('ja-JP');
  return v < -0.5 ? `−¥${n}` : `¥${n}`;
}

function fmtTimes(n) {
  return n >= 10 ? Math.round(n).toLocaleString('ja-JP') : n.toFixed(1).replace(/\.0$/, '');
}

// 「カツ丼 約1.5杯分」など（小さい額は缶コーヒーで）
export function treatText(yen) {
  if (!(yen >= 1)) return '';
  const t = treats(yen);
  return yen >= KATSUDON_YEN ? `カツ丼 約${fmtTimes(t.katsudon)}杯分` : `缶コーヒー 約${fmtTimes(t.coffee)}本分`;
}

export function ymLabel(ym) {
  const [y, m] = ym.split('-').map(Number);
  return `${y}年${m}月`;
}

export function summaryNow() {
  return savingsSummary(state.records(), (id) => state.product(id), { today: todayStr() });
}

// ホームに出す小さなカード（「買った」記録がなければ出さない）
export function savingsTile() {
  if (!state.records().some((r) => r.bought)) return '';
  const sum = summaryNow();
  const m = sum.thisMonth;
  let main;
  if (!m.count) main = html`<p class="tile-value is-muted">今月はまだありません</p>`;
  else if (m.saved >= 0.5) main = html`<p class="tile-value">${fmtSaved(m.saved)} <span class="tile-unit">浮いた</span></p><p class="tile-sub">${treatText(m.saved)}</p>`;
  else if (m.saved <= -0.5) main = html`<p class="tile-value">${fmtSaved(-m.saved)} <span class="tile-unit">高く買った</span></p>`;
  else main = html`<p class="tile-value">¥0 <span class="tile-unit">（ほかのお店と同じくらい）</span></p>`;
  return html`<a class="card stat-tile" href="#/savings">
    <p class="tile-label">💰 今月の節約</p>
    ${main}
    <p class="tile-foot">先月 ${fmtSaved(sum.lastMonth.saved)} ・ これまで ${fmtSaved(sum.total.saved)}（${sum.total.count}回）</p>
  </a>`;
}

export default {
  live: true,
  render(el) {
    const sum = summaryNow();
    const mode = state.settings().priceDisplay;
    const today = todayStr();
    const m = sum.thisMonth;
    const months = sum.months.slice(0, 12);
    const max = Math.max(1, ...months.map((x) => Math.abs(x.saved)));

    mount(el, html`
      ${appBar({ title: '節約メーター', left: backButton('/') })}
      <div class="page">
        ${sum.items.length || sum.uncomparable
          ? html`
            <section class="section">
              <div class="card hero-card">
                <p class="tile-label">${ymLabel(m.ym)}（今月）</p>
                <p class="hero-value">${m.saved <= -0.5 ? fmtSaved(-m.saved) : fmtSaved(m.saved)}</p>
                <p class="hero-sub">${!m.count ? 'まだ「買った」記録がありません' : m.saved <= -0.5 ? 'ほかのお店の平均より高く買っています' : 'ほかのお店の平均より浮きました'}</p>
                ${m.saved >= 1
                  ? html`<p class="hero-treat">🍱 カツ丼 約${fmtTimes(treats(m.saved).katsudon)}杯 ・ ☕ 缶コーヒー 約${fmtTimes(treats(m.saved).coffee)}本</p>`
                  : ''}
                <p class="tile-foot">先月 ${fmtSaved(sum.lastMonth.saved)} ・ これまで ${fmtSaved(sum.total.saved)}（${sum.total.count}回）</p>
              </div>
            </section>

            ${months.length
              ? html`<section class="section">
                  <h2 class="section-title">月ごと</h2>
                  <div class="card"><ul class="hbar-list">
                    ${months.map((x) => html`<li class="hbar-row"><span class="hbar-static">
                      <span class="hbar-name">${ymLabel(x.ym)}</span>
                      <span class="hbar-track" aria-hidden="true"><span class="hbar-fill${x.saved < 0 ? ' is-minus' : ''}" style="width:${((Math.abs(x.saved) / max) * 100).toFixed(1)}%"></span></span>
                      <span class="hbar-value">${fmtSaved(x.saved)}（${x.count}回）</span>
                    </span></li>`)}
                  </ul></div>
                </section>`
              : ''}

            ${sum.items.length
              ? html`<section class="section">
                  <h2 class="section-title">買ったもの（${sum.items.length}件）</h2>
                  <ul class="card list">
                    ${sum.items.map((it) => {
                      const r = it.record;
                      return html`<li><a class="row record-row" href="#/records/${r.id}/edit">
                        <span class="record-date">${fmtDate(r.date, today)}</span>
                        <span class="row-main is-wrap">
                          <span class="row-title">${it.product.name}</span>
                          <span class="row-sub">${storeName(r.storeId)} ・ ${fmtAmount(r)} ${fmtPrice(r.price)}${boughtCountOf(r) > 1 ? ` ×${boughtCountOf(r)}` : ''}</span>
                          <span class="row-meta">ほかの${it.reference.stores}店の平均 ${unitPriceText(it.reference.price, it.product, mode).long}</span>
                        </span>
                        <span class="row-end"><span class="price ${it.saved <= -0.5 ? 'is-minus' : ''}">${it.saved <= -0.5 ? '' : '+'}${fmtSaved(it.saved)}</span></span>
                      </a></li>`;
                    })}
                  </ul>
                </section>`
              : ''}
            ${sum.uncomparable ? html`<p class="section-note">ほかのお店の記録がなくて比べられない「買った」記録が ${sum.uncomparable}件あります。</p>` : ''}
            <p class="section-note">浮いた額は「ほかのお店の、買った日までの最新の通常価格（90日以内）の平均」と比べた差 × 買った量です。高いお店で買ったときはマイナスになります。カツ丼は ¥${KATSUDON_YEN}、缶コーヒーは ¥${CAN_COFFEE_YEN} で換算。</p>`
          : emptyState({
              emoji: '💰',
              title: 'まだ「買った」記録がありません',
              text: '価格を記録するときに「買った」をオンにすると、ほかのお店より安く買えた額をここで数えます。',
              action: html`<a class="btn is-primary" href="#/record">記録する</a>`,
            })}
      </div>`);
  },
};
