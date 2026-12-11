// ハッシュ（#/products/xxx）での画面切り替え
// ・ふつう（ブラウザ）: アプリ内の履歴の深さ（idx）を history.state に持たせて、「戻る」で戻れるかを判断する
// ・memory モード（ホーム画面のアプリ）: ブラウザの履歴は増やさず（いつも replaceState）、「戻る」はアプリの中の stack で持つ。
//   戻る先の履歴がないので、iPhone の左端からのスワイプ（OS の「戻る」）が起きず、アプリの横スワイプとぶつからない

let idx = 0;
let handler = null;
let pendingReplace = null;
const scrollPos = new Map();

let memory = false;
let stack = []; // memory モードの履歴 [{ path, scrollY }]（path は「/products/xxx?a=1」の形）
const STACK_KEY = 'ph.navStack.v1'; // 読み込み直し（更新など）でも戻れるように、このタブの間だけ保存
const STACK_MAX = 50;

const currentPath = () => location.hash.replace(/^#/, '') || '/';

function saveStack() {
  try {
    sessionStorage.setItem(STACK_KEY, JSON.stringify(stack));
  } catch {
    /* 保存できなくても、この起動中は戻れる */
  }
}

function loadStack() {
  try {
    const list = JSON.parse(sessionStorage.getItem(STACK_KEY));
    return Array.isArray(list) ? list.filter((e) => e && typeof e.path === 'string').slice(-STACK_MAX) : [];
  } catch {
    return [];
  }
}

// アドレスだけ書きかえる（履歴は増やさない）
const setUrl = (path) => history.replaceState(history.state, '', `#${path}`);
const top = () => stack[stack.length - 1];

function rememberScroll() {
  if (stack.length) top().scrollY = window.scrollY;
}

// 前の版のときに作った履歴が残っていて、OS の「戻る」で戻ったとき（次に起動し直すまでのあいだだけ）
function onMemoryPopState() {
  const here = currentPath();
  if (stack.length > 1 && stack[stack.length - 2].path === here) {
    stack.pop();
    saveStack();
    emit(top().scrollY || 0);
    return;
  }
  stack[Math.max(0, stack.length - 1)] = { path: here, scrollY: 0 };
  saveStack();
  emit(0);
}

export function parse() {
  const raw = location.hash.replace(/^#/, '') || '/';
  const q = raw.indexOf('?');
  const path = (q >= 0 ? raw.slice(0, q) : raw) || '/';
  const query = Object.fromEntries(new URLSearchParams(q >= 0 ? raw.slice(q + 1) : ''));
  return { path, query };
}

function emit(scrollY) {
  const { path, query } = parse();
  handler({ path, query, scrollY });
}

export function start(fn, { memory: useMemory = false } = {}) {
  handler = fn;
  memory = useMemory;
  if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
  if (!history.state || typeof history.state.idx !== 'number') history.replaceState({ idx: 0 }, '');
  idx = history.state.idx;
  if (memory) {
    const saved = loadStack();
    const here = currentPath();
    stack = saved.length && saved[saved.length - 1].path === here ? saved : [{ path: here, scrollY: 0 }];
    saveStack();
  }

  window.addEventListener('popstate', (e) => {
    if (memory) {
      onMemoryPopState();
      return;
    }
    scrollPos.set(idx, window.scrollY);
    idx = e.state && typeof e.state.idx === 'number' ? e.state.idx : idx + 1;
    if (!e.state) history.replaceState({ idx }, '');
    if (pendingReplace != null) {
      const path = pendingReplace;
      pendingReplace = null;
      history.replaceState({ idx }, '', `#${path}`);
      emit(0);
      return;
    }
    emit(scrollPos.get(idx) ?? 0);
  });

  // アプリ内リンク（href="#/..."）はここで処理する
  document.addEventListener('click', (e) => {
    const a = e.target.closest('a[href^="#/"]');
    if (!a || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    navigate(a.getAttribute('href').slice(1), { replace: a.dataset.replace === 'true' });
  });

  emit(0);
}

export function navigate(path, { replace = false } = {}) {
  if (memory) {
    rememberScroll();
    const entry = { path, scrollY: 0 };
    if (replace && stack.length) stack[stack.length - 1] = entry;
    else stack.push(entry);
    if (stack.length > STACK_MAX) stack.splice(0, stack.length - STACK_MAX);
    saveStack();
    setUrl(path);
    emit(0);
    return;
  }
  scrollPos.set(idx, window.scrollY);
  if (replace) {
    history.replaceState({ idx }, '', `#${path}`);
  } else {
    idx += 1;
    history.pushState({ idx }, '', `#${path}`);
  }
  emit(0);
}

// 前の画面へ。アプリ内の履歴がなければ fallback へ
export function back(fallback = '/') {
  if (memory) {
    if (stack.length > 1) {
      stack.pop();
      saveStack();
      setUrl(top().path);
      emit(top().scrollY || 0);
    } else {
      navigate(fallback, { replace: true });
    }
    return;
  }
  if (idx > 0) history.back();
  else navigate(fallback, { replace: true });
}

// 履歴を最初まで戻してから path を表示（削除したものの画面に戻らないように）
export function resetTo(path) {
  if (memory) {
    stack = [{ path, scrollY: 0 }];
    saveStack();
    setUrl(path);
    emit(0);
    return;
  }
  if (idx > 0) {
    pendingReplace = path;
    history.go(-idx);
  } else {
    navigate(path, { replace: true });
  }
}

export function canGoBack() {
  return memory ? stack.length > 1 : idx > 0;
}

export function isMemoryMode() {
  return memory;
}
