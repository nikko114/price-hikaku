// カテゴリの編集（追加・名前/絵文字/税率の変更・削除）
import { html, mount, appBar, backButton, toast, confirmDanger, saveErrorMessage } from '../ui.js';
import { icons } from '../icons.js';
import * as state from '../state.js';
import { segmented, pressSeg } from './common.js';

const NEW = '\u0000new'; // 追加中の行

export default {
  live: false,
  render(el) {
    let editing = null; // 編集中のカテゴリ名（NEW なら追加）
    let draft = null; // { name, emoji, taxRate }

    // 設定のカテゴリ＋商品で使われているのに一覧にないもの
    function rows() {
      const cats = state.settings().categories || [];
      const known = new Set(cats.map((c) => c.name));
      const extra = [...new Set(state.products().map((p) => p.category).filter((c) => c && !known.has(c)))].map((name) => ({ name, taxRate: 8, emoji: '📦', extra: true }));
      return [...cats, ...extra];
    }

    const countOf = (name) => state.products().filter((p) => p.category === name).length;

    function editorHtml() {
      return html`<li class="cat-editor">
        <div class="field cat-edit-row">
          <label class="cat-emoji">
            <span class="sr-only">絵文字</span>
            <input class="input" data-ref="emoji" value="${draft.emoji}" maxlength="8" aria-label="絵文字" autocomplete="off">
          </label>
          <label class="cat-name">
            <span class="sr-only">カテゴリ名</span>
            <input class="input" data-ref="name" value="${draft.name}" placeholder="カテゴリ名（例: ペット用品）" autocomplete="off" enterkeyhint="done">
          </label>
        </div>
        <div class="field field-inline">
          <span class="field-label">税率（新しい商品の最初の値）</span>
          ${segmented('tax', [[8, '8%'], [10, '10%']], draft.taxRate, { label: '税率', small: true })}
        </div>
        <div class="field button-row">
          <button type="button" class="btn is-small is-primary" data-act="save">保存</button>
          <button type="button" class="btn is-small" data-act="cancel">キャンセル</button>
          ${editing !== NEW ? html`<button type="button" class="btn is-small is-danger" data-act="delete">${icons.trash}<span>削除</span></button>` : ''}
        </div>
      </li>`;
    }

    function draw() {
      const list = rows();
      mount(el, html`
        ${appBar({ title: 'カテゴリ', left: backButton('/settings') })}
        <div class="page">
          <p class="section-note">商品の分け方です。名前を変えると、そのカテゴリの商品もいっしょに変わります。税率は、新しく商品を作るときの最初の値です（作ってある商品の税率は変わりません）。</p>
          <ul class="card list">
            ${list.map((c) => (editing === c.name
              ? editorHtml()
              : html`<li><button type="button" class="row cat-row" data-edit="${c.name}">
                  <span class="thumb" aria-hidden="true" data-fallback="${c.emoji || '📦'}"></span>
                  <span class="row-main">
                    <span class="row-title">${c.name}</span>
                    <span class="row-sub">${countOf(c.name)}品${c.extra ? ' ・ 一覧になかったカテゴリ' : ''}</span>
                  </span>
                  <span class="badge">税${c.taxRate}%</span>
                  ${icons.chevron}
                </button></li>`))}
            ${editing === NEW ? editorHtml() : ''}
          </ul>
          ${editing === NEW ? '' : html`<div class="actions"><button type="button" class="btn is-block" data-act="add">${icons.plus}<span>カテゴリを追加</span></button></div>`}
        </div>`);
      const nameInput = el.querySelector('[data-ref="name"]');
      if (nameInput && editing === NEW) nameInput.focus({ preventScroll: true });
    }

    function startEdit(name) {
      const c = rows().find((x) => x.name === name);
      if (!c) return;
      editing = name;
      draft = { name: c.name, emoji: c.emoji || '📦', taxRate: c.taxRate || 8 };
      draw();
    }

    function save() {
      try {
        state.saveCategory(editing === NEW ? null : editing, draft);
      } catch (e) {
        toast(e.name === 'StorageFullError' ? saveErrorMessage(e) : e.message);
        return;
      }
      toast(editing === NEW ? 'カテゴリを追加しました' : 'カテゴリを更新しました');
      editing = null;
      draft = null;
      draw();
    }

    async function remove() {
      const name = editing;
      const n = countOf(name);
      const ok = await confirmDanger({ title: `「${name}」を削除しますか？`, message: n ? `このカテゴリの商品 ${n}品は「カテゴリなし」になります。` : '' });
      if (!ok) return;
      let undo;
      try {
        undo = state.deleteCategory(name);
      } catch (e) {
        toast(saveErrorMessage(e));
        return;
      }
      editing = null;
      draft = null;
      draw();
      toast(`「${name}」を削除しました`, {
        actionLabel: '元に戻す',
        onAction: () => {
          try {
            undo();
          } catch (e) {
            toast(saveErrorMessage(e));
          }
          draw();
        },
      });
    }

    el.addEventListener('input', (e) => {
      const name = e.target.dataset.ref;
      if (draft && (name === 'name' || name === 'emoji')) draft[name] = e.target.value;
    });
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229 && e.target.dataset.ref === 'name') {
        e.preventDefault();
        save();
      }
    });
    el.addEventListener('click', (e) => {
      const segBtn = e.target.closest('[data-seg="tax"] button');
      if (segBtn && draft) {
        draft.taxRate = Number(pressSeg(segBtn));
        return;
      }
      const row = e.target.closest('[data-edit]');
      if (row) return startEdit(row.dataset.edit);
      const act = e.target.closest('[data-act]')?.dataset.act;
      if (act === 'add') {
        editing = NEW;
        draft = { name: '', emoji: '📦', taxRate: 8 };
        draw();
      }
      if (act === 'save') save();
      if (act === 'cancel') {
        editing = null;
        draft = null;
        draw();
      }
      if (act === 'delete') remove();
    });

    draw();
  },
};
