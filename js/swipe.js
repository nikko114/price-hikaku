// 横スワイプで画面を切り替える（タッチ操作だけ）
// - 指を横に動かすと中身（.view > .page）がついてきて、離したときに十分動いていれば切り替える
// - グラフ・横にスクロールできるところ・入力欄の上、画面の端（iPhone の端の操作とぶつかる）からは始めない

const EDGE = 24; // 画面の端から何 px は無視するか
const THRESHOLD = 0.22; // 画面幅のどれだけ動いたら切り替えるか
const FLICK_SPEED = 0.5; // px/ms。速くはらったら短くても切り替える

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

/**
 * @param {HTMLElement} root 画面の入れ物（#view）
 * @param {{ targetFor:(dir:'next'|'prev')=>boolean, go:(dir:'next'|'prev')=>void }} opts
 *   targetFor: その向きに切り替え先があるか ／ go: 切り替える
 */
export function setupSwipe(root, { targetFor, go }) {
  let g = null; // 進行中のジェスチャー

  const page = () => root.querySelector('.view > .page');

  function reset(el, animate) {
    if (!el) return;
    el.style.transition = animate ? 'transform 0.2s ease, opacity 0.2s ease' : '';
    el.style.transform = '';
    el.style.opacity = '';
    if (animate) setTimeout(() => { el.style.transition = ''; }, 220);
  }

  root.addEventListener('touchstart', (e) => {
    g = null;
    if (e.touches.length !== 1 || document.body.classList.contains('no-tabbar') || document.querySelector('dialog[open]')) return;
    const t = e.touches[0];
    if (t.clientX < EDGE || t.clientX > window.innerWidth - EDGE || blocked(e.target)) return;
    g = { x: t.clientX, y: t.clientY, t: performance.now(), dx: 0, horizontal: null, el: page() };
  }, { passive: true });

  root.addEventListener('touchmove', (e) => {
    if (!g) return;
    const t = e.touches[0];
    const dx = t.clientX - g.x;
    const dy = t.clientY - g.y;
    if (g.horizontal == null) {
      if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
      g.horizontal = Math.abs(dx) > Math.abs(dy) * 1.5; // ななめ・縦はふつうのスクロールにまかせる
      if (!g.horizontal) {
        g = null;
        return;
      }
    }
    g.dx = dx;
    if (!g.el) return;
    const dir = dx < 0 ? 'next' : 'prev';
    const can = targetFor(dir);
    const shift = can ? dx * 0.6 : dx * 0.12; // 行き先がないときは少しだけ動いて戻る
    g.el.style.transition = '';
    g.el.style.transform = `translateX(${shift}px)`;
    g.el.style.opacity = can ? String(Math.max(0.4, 1 - Math.abs(dx) / window.innerWidth)) : '';
  }, { passive: true });

  function end() {
    if (!g) return;
    const { dx, t, el, horizontal } = g;
    g = null;
    if (!horizontal) return;
    const dir = dx < 0 ? 'next' : 'prev';
    const speed = Math.abs(dx) / Math.max(1, performance.now() - t);
    const far = Math.abs(dx) > window.innerWidth * THRESHOLD || (speed > FLICK_SPEED && Math.abs(dx) > 40);
    if (far && targetFor(dir)) {
      go(dir);
      return;
    }
    reset(el, true);
  }

  root.addEventListener('touchend', end, { passive: true });
  root.addEventListener('touchcancel', () => {
    if (g?.el) reset(g.el, true);
    g = null;
  }, { passive: true });
}
