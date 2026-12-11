// 横スワイプで画面を切り替える（タッチ操作だけ）
// - なぞりはじめの向きで「横」か「縦（ふつうのスクロール）」かを決める。
//   横なら縦のスクロールを止めて、中身（.view > .page）を指にぴったりついてこさせる（上のバーは動かさない）
// - 離したとき、画面幅の 1/4 以上動いているか、すばやくはらっていれば、今の中身を流しきってから切り替える
// - グラフ・横にスクロールできるところ・入力欄の上からは始めない
import { isStandalone } from './ui.js';

const LOCK = 8; // これだけ動いたら向きを決める（px）
const RATIO = 1.15; // 横の動きが縦のこれ倍より大きければ「横」（およそ 40° まで）
const COMMIT = 0.25; // 画面幅のこれだけ動いたら切り替える
const FLICK_SPEED = 0.45; // px/ms。これより速くはらったら、短くても切り替える
const FLICK_MIN = 30; // はらうときも、最低これだけは動かす（px）
const SAMPLE_MS = 100; // 離す直前のこの時間の動きから速さを出す
const SNAP = 'cubic-bezier(0.2, 0.8, 0.3, 1)';

function blocked(target) {
  for (let el = target; el && el !== document.body; el = el.parentElement) {
    if (el.matches?.('input, textarea, select, [contenteditable="true"], .chart-svg, [data-noswipe], dialog')) return true;
    if (el.scrollWidth > el.clientWidth + 1) {
      const ox = getComputedStyle(el).overflowX;
      if (ox === 'auto' || ox === 'scroll') return true; // 横にスクロールできる場所（チップの並びなど）
    }
  }
  return false;
}

// 行き先がない向きは、端で重くなるように少しだけ動かす（iOS の端の引っぱりと同じ式）
function rubber(d, w) {
  return Math.sign(d) * (1 - 1 / ((Math.abs(d) * 0.55) / w + 1)) * w * 0.5;
}

function findTouch(list, id) {
  for (const t of list) if (t.identifier === id) return t;
  return null;
}

/**
 * @param {HTMLElement} root 画面の入れ物（#view）
 * @param {{ targetFor:(dir:'next'|'prev')=>boolean, go:(dir:'next'|'prev')=>void }} opts
 *   targetFor: その向きに切り替え先があるか ／ go: 切り替える
 */
export function setupSwipe(root, { targetFor, go }) {
  let g = null; // 進行中のなぞり
  let busy = false; // 流しきるアニメーションの最中
  let swallow = null; // なぞったあとに来る click を無視する { el, until }

  const reduceMotion = () => !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  // ホーム画面のアプリはブラウザの履歴を増やさない（router の memory モード）ので、iPhone の左端スワイプの
  // 「戻る」が起きない → 端から始めてもよい。ブラウザでは端の 20px は OS の「戻る・進む」にゆずる
  const edge = () => (isStandalone() ? 0 : 20);

  function place(el, x, fade) {
    el.style.transform = x ? `translate3d(${x}px, 0, 0)` : '';
    el.style.opacity = fade && x ? String(Math.max(0.5, 1 - (Math.abs(x) / window.innerWidth) * 0.5)) : '';
  }

  // 元の位置へ戻す
  function settle(el) {
    if (!el) return;
    el.style.transition = `transform 0.28s ${SNAP}, opacity 0.28s ease`;
    place(el, 0, false);
    const clear = () => {
      if (g?.el === el) return; // もう次のなぞりが始まっている
      el.style.transition = '';
      el.style.willChange = '';
    };
    el.addEventListener('transitionend', clear, { once: true });
    setTimeout(clear, 340);
  }

  // 今の中身を画面の外まで流してから切り替える
  function slideOut(el, dir, x, v, done) {
    if (reduceMotion()) {
      done();
      return;
    }
    const w = window.innerWidth;
    const to = dir === 'next' ? -w : w;
    const ms = Math.round(Math.min(220, Math.max(100, Math.abs(to - x) / Math.max(Math.abs(v), 1.5))));
    busy = true;
    el.style.transition = `transform ${ms}ms ${SNAP}, opacity ${ms}ms linear`;
    el.style.transform = `translate3d(${to}px, 0, 0)`;
    el.style.opacity = '0';
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      busy = false;
      done();
    };
    el.addEventListener('transitionend', finish, { once: true });
    setTimeout(finish, ms + 60);
  }

  function cancel() {
    if (g?.locked) settle(g.el);
    g = null;
  }

  root.addEventListener(
    'touchstart',
    (e) => {
      if (busy) return;
      if (g) {
        cancel(); // 2本目の指が触れたら（ピンチなど）やめる
        return;
      }
      if (e.touches.length !== 1 || document.body.classList.contains('no-tabbar') || document.querySelector('dialog[open]')) return;
      const t = e.touches[0];
      const w = window.innerWidth;
      if (t.clientX < edge() || t.clientX > w - edge() || blocked(e.target)) return;
      const el = root.querySelector('.view > .page');
      if (!el) return;
      g = { id: t.identifier, x0: t.clientX, y0: t.clientY, sy: 0, w, el, locked: false, x: 0, next: false, prev: false, samples: [] };
    },
    { passive: true },
  );

  root.addEventListener(
    'touchmove',
    (e) => {
      if (!g) return;
      if (e.touches.length > 1) {
        cancel();
        return;
      }
      const t = findTouch(e.changedTouches, g.id) || findTouch(e.touches, g.id);
      if (!t) return;
      const dx = t.clientX - g.x0;
      const dy = t.clientY - g.y0;
      if (!g.locked) {
        if (Math.abs(dx) < LOCK && Math.abs(dy) < LOCK) return;
        // 縦・ななめはふつうのスクロールにまかせる
        if (Math.abs(dx) <= Math.abs(dy) * RATIO) {
          g = null;
          return;
        }
        g.locked = true;
        g.sy = window.scrollY; // ここから縦に動いたら、ブラウザがスクロールしている（慣性スクロールの止まりぎわの分は数えない）
        g.next = targetFor('next');
        g.prev = targetFor('prev');
        g.el.style.animation = 'none'; // 入ってくるアニメーションの途中でも、すぐ指についてくる
        g.el.style.transition = 'none';
        g.el.style.willChange = 'transform';
      }
      // ブラウザがもう縦にスクロールし始めていて止められなかったら、横はやめる（両方動くとぶれる）
      if (Math.abs(window.scrollY - g.sy) > 2) {
        cancel();
        return;
      }
      // 横に動かしている間は、縦にスクロールしない
      // （Chrome は指がほとんど動いていない間の touchmove を止められない形で送ってくるが、その間はスクロールも始まらない）
      if (e.cancelable) e.preventDefault();
      const can = dx < 0 ? g.next : g.prev;
      g.x = can ? dx : rubber(dx, g.w);
      place(g.el, g.x, can);
      const now = performance.now();
      g.samples.push({ t: now, dx });
      if (g.samples.length > 12) g.samples.shift();
    },
    { passive: false },
  );

  root.addEventListener(
    'touchend',
    (e) => {
      if (!g) return;
      if (!findTouch(e.changedTouches, g.id)) return; // ほかの指が離れただけ
      const cur = g;
      g = null;
      if (!cur.locked) return;
      if (e.cancelable) e.preventDefault(); // なぞりのあとの click を出さない
      swallow = { el: cur.el, until: performance.now() + 400 };
      // 速さ: 離す直前 SAMPLE_MS の動き（指を止めてから離したら 0）
      const now = performance.now();
      const recent = cur.samples.filter((s) => now - s.t <= SAMPLE_MS);
      const last = cur.samples[cur.samples.length - 1];
      const dx = last ? last.dx : 0;
      const v = recent.length >= 2 ? (recent[recent.length - 1].dx - recent[0].dx) / Math.max(1, recent[recent.length - 1].t - recent[0].t) : 0;
      const dir = dx < 0 ? 'next' : 'prev';
      const can = dir === 'next' ? cur.next : cur.prev;
      const far = Math.abs(dx) > cur.w * COMMIT;
      const flick = Math.abs(v) > FLICK_SPEED && Math.sign(v) === Math.sign(dx) && Math.abs(dx) > FLICK_MIN;
      const flickBack = Math.abs(v) > 0.2 && Math.sign(v) !== Math.sign(dx); // 最後に戻す向きへはらった
      if (can && (flick || (far && !flickBack))) slideOut(cur.el, dir, cur.x, v, () => go(dir));
      else settle(cur.el);
    },
    { passive: false },
  );

  root.addEventListener('touchcancel', cancel, { passive: true });

  // ボタンの上から横になぞったときなどに、なぞりのあとで click が来ても押したことにしない
  root.addEventListener(
    'click',
    (e) => {
      if (swallow && performance.now() < swallow.until && swallow.el.contains(e.target)) {
        e.preventDefault();
        e.stopPropagation();
      }
    },
    true,
  );
}
