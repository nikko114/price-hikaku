// JAN（EAN-13 / EAN-8）バーコード
// DOM に触らない純粋関数（tests/barcode.test.js でテスト）。カメラの画面は views/scanner.js
//
// 読み取りの流れ: 画像の横1列の明るさ → 白黒の幅の並び（2通りの方法で作る）
// → ガード（両端と真ん中の細い線）を探す → 1桁ずつ幅のパターンを照らし合わせる → チェックデジットで確かめる

// ---- 番号 ----

// 最後の1桁（チェックデジット）を計算する。body はチェックデジットを除いた数字
export function eanCheckDigit(body) {
  let sum = 0;
  for (let i = 0; i < body.length; i += 1) {
    const d = body.charCodeAt(body.length - 1 - i) - 48;
    sum += i % 2 === 0 ? d * 3 : d;
  }
  return (10 - (sum % 10)) % 10;
}

export function isValidEan(code) {
  if (typeof code !== 'string' || !/^(\d{8}|\d{13})$/.test(code)) return false;
  return eanCheckDigit(code.slice(0, -1)) === code.charCodeAt(code.length - 1) - 48;
}

// 手で入れた番号を JAN にそろえる（全角数字・空白・ハイフン OK。UPC-A の12桁は先頭に0を足す）。だめなら null
export function normalizeJan(input) {
  const digits = String(input ?? '').normalize('NFKC').replace(/[\s-]/g, '');
  if (!/^\d+$/.test(digits)) return null;
  const code = digits.length === 12 ? `0${digits}` : digits;
  return isValidEan(code) ? code : null;
}

// 数字だけで、バーコードの番号として読めそうなら true（検索欄で使う）
export function looksLikeJan(input) {
  return /^\d{8,13}$/.test(String(input ?? '').normalize('NFKC').replace(/[\s-]/g, ''));
}

// お店の中だけで使うバーコード（量り売りの肉・魚・野菜、お店で付けた値札など）
// 毎回ちがう番号（重さや値段が入っている）なので、商品の登録には使えない
// EAN-13: 02, 04, 20〜29 で始まる / EAN-8: 0, 2 で始まる
export function isInStoreCode(code) {
  const s = String(code ?? '');
  if (/^\d{13}$/.test(s)) return /^(02|04|2\d)/.test(s);
  if (/^\d{8}$/.test(s)) return /^[02]/.test(s);
  return false;
}

// ---- 幅のパターン ----
// 1桁 = 4本の幅（合計7モジュール）。左半分は 白黒白黒、右半分は 黒白黒白
const L_CODES = [[3, 2, 1, 1], [2, 2, 2, 1], [2, 1, 2, 2], [1, 4, 1, 1], [1, 1, 3, 2], [1, 2, 3, 1], [1, 1, 1, 4], [1, 3, 1, 2], [1, 2, 1, 3], [3, 1, 1, 2]];
const G_CODES = L_CODES.map((p) => [...p].reverse());
// 先頭の数字は、左6桁の L / G の並びで表す
const PARITY = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL'];

// 照らし合わせには「隣り合う 白+黒 の幅」（線が太って・細って写っても変わらない）を使い、
// それが同じになる組（1 と 7、2 と 8）は黒の幅の合計で見分ける
// 逆向きに読んだときの形（右半分の G）も候補に入れておき、それがいちばん近ければ読み違いとして捨てる
const cand = (digit, parity, p, barsAt) => ({ digit, parity, e1: p[0] + p[1], e2: p[1] + p[2], bars: p[barsAt] + p[barsAt + 2] });
const LEFT_CANDS = [...L_CODES.map((p, d) => cand(d, 'L', p, 1)), ...G_CODES.map((p, d) => cand(d, 'G', p, 1))];
const RIGHT_CANDS = [...L_CODES.map((p, d) => cand(d, 'R', p, 0)), ...G_CODES.map((p, d) => cand(d, 'X', p, 0))];

// バーコードの白黒（1 = 黒）。テストと、画面での表示用
export function eanModules(code) {
  if (!isValidEan(code)) return null;
  const bits = [];
  const put = (widths, darkFirst) => widths.forEach((w, i) => {
    for (let k = 0; k < w; k += 1) bits.push((i % 2 === 0) === darkFirst ? 1 : 0);
  });
  const digits = [...code].map(Number);
  const guard = () => put([1, 1, 1], true);
  const middle = () => put([1, 1, 1, 1, 1], false);
  guard();
  if (code.length === 13) {
    const parity = PARITY[digits[0]];
    for (let j = 0; j < 6; j += 1) put((parity[j] === 'L' ? L_CODES : G_CODES)[digits[1 + j]], false);
    middle();
    for (let j = 0; j < 6; j += 1) put(L_CODES[digits[7 + j]], true);
  } else {
    for (let j = 0; j < 4; j += 1) put(L_CODES[digits[j]], false);
    middle();
    for (let j = 0; j < 4; j += 1) put(L_CODES[digits[4 + j]], true);
  }
  guard();
  return bits;
}

// ---- 幅の並びから読む ----
// runs: 白から始まる幅の並び（偶数番目が白、奇数番目が黒）

const MAX_DIGIT_ERROR = 1.1; // 1桁の照らし合わせのずれ（モジュール）の上限
// ぼけた写真では、太い線は細く・細い線は太く写る（平均に寄る）。その寄り具合を何通りか戻して試す
const SPREADS = [1, 1.3, 1.6, 2];

function decodeDigit(runs, at, cands, barsAt, spread) {
  const w0 = runs[at];
  const w1 = runs[at + 1];
  const w2 = runs[at + 2];
  const w3 = runs[at + 3];
  const k = 7 / (w0 + w1 + w2 + w3);
  // 2本分の幅の平均は 3.5 モジュール
  const e1 = 3.5 + ((w0 + w1) * k - 3.5) * spread;
  const e2 = 3.5 + ((w1 + w2) * k - 3.5) * spread;
  const bars = 3.5 + ((barsAt === 1 ? w1 + w3 : w0 + w2) * k - 3.5) * spread;
  let best = null;
  let bestD = Infinity;
  for (const c of cands) {
    const d = Math.abs(e1 - c.e1) + Math.abs(e2 - c.e2);
    if (d < bestD - 1e-9 || (Math.abs(d - bestD) <= 1e-9 && Math.abs(bars - c.bars) < Math.abs(bars - best.bars))) {
      best = c;
      bestD = d;
    }
  }
  return bestD <= MAX_DIGIT_ERROR ? best : null;
}

function sumRuns(runs, from, count) {
  let s = 0;
  for (let i = from; i < from + count; i += 1) s += runs[i];
  return s;
}

// 線の幅がモジュールの大きさとして妥当か
const near = (width, count, m) => width >= count * m * 0.5 && width <= count * m * 1.6;

function decodeAt(runs, i, kind) {
  const len = kind === 13 ? 59 : 43;
  const modules = kind === 13 ? 95 : 67;
  const half = kind === 13 ? 6 : 4;
  if (i + len >= runs.length) return null;
  const m = sumRuns(runs, i, len) / modules;
  if (!(m > 0)) return null;
  // 左右の余白（本来は 7〜11 モジュール。EAN-13 はゆるめに見る。EAN-8 は EAN-13 の中で誤って読まないように広めに）
  const quiet = kind === 13 ? 2.5 : 5;
  if (runs[i - 1] < m * quiet || runs[i + len] < m * quiet) return null;
  // 両端と真ん中のガード
  if (!near(sumRuns(runs, i, 3), 3, m) || !near(sumRuns(runs, i + len - 3, 3), 3, m)) return null;
  const mid = i + 3 + half * 4;
  if (!near(sumRuns(runs, mid, 5), 5, m)) return null;
  for (let j = 0; j < half * 2; j += 1) {
    if (!near(sumRuns(runs, j < half ? i + 3 + j * 4 : mid + 5 + (j - half) * 4, 4), 7, m)) return null;
  }
  for (const spread of SPREADS) {
    const code = digitsAt(runs, i, kind, half, mid, spread);
    if (code) return code;
  }
  return null;
}

function digitsAt(runs, i, kind, half, mid, spread) {
  let digits = '';
  let parity = '';
  for (let j = 0; j < half; j += 1) {
    const c = decodeDigit(runs, i + 3 + j * 4, LEFT_CANDS, 1, spread);
    if (!c || (kind === 8 && c.parity !== 'L')) return null;
    digits += c.digit;
    parity += c.parity;
  }
  for (let j = 0; j < half; j += 1) {
    const c = decodeDigit(runs, mid + 5 + j * 4, RIGHT_CANDS, 0, spread);
    if (!c || c.parity !== 'R') return null;
    digits += c.digit;
  }
  let code = digits;
  if (kind === 13) {
    const first = PARITY.indexOf(parity);
    if (first < 0) return null;
    code = first + digits;
  }
  return isValidEan(code) ? code : null;
}

// 幅の並びから読めた番号（なければ空の配列）
export function decodeRuns(runs) {
  const found = [];
  for (let i = 1; i < runs.length; i += 2) {
    let code = decodeAt(runs, i, 13);
    if (code) i += 58; // 読めた EAN-13 の中は飛ばす
    else code = decodeAt(runs, i, 8);
    if (code && !found.includes(code)) found.push(code);
  }
  return found;
}

// 逆向き（バーコードが上下逆さま）
export function reverseRuns(runs) {
  const r = Array.from(runs).reverse();
  if (r.length % 2 === 0) r.unshift(0); // 黒で終わっていたら、白（幅0）から始める
  return r;
}

// ---- 明るさの列 → 幅の並び ----

function smooth(row) {
  const n = row.length;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    const a = row[i > 0 ? i - 1 : i];
    const b = row[i];
    const c = row[i < n - 1 ? i + 1 : i];
    out[i] = (a + 2 * b + c) / 4;
  }
  return out;
}

// 前後 r 個の範囲の最小（最大）
function slidingExtreme(a, r, takeMax) {
  const n = a.length;
  const out = new Float32Array(n);
  const dq = new Int32Array(n);
  let head = 0;
  let tail = 0;
  for (let j = 0; j < n + r; j += 1) {
    if (j < n) {
      const v = a[j];
      while (tail > head && (takeMax ? a[dq[tail - 1]] <= v : a[dq[tail - 1]] >= v)) tail -= 1;
      dq[tail] = j;
      tail += 1;
    }
    const i = j - r;
    if (i >= 0) {
      while (dq[head] < i - r) head += 1;
      out[i] = a[dq[head]];
    }
  }
  return out;
}

const defaultRadius = (n) => Math.max(6, Math.round(n / 20));

// 方法1: 近くの明るい所と暗い所のまん中で白黒を分ける（境目は小数点以下まで求める）
export function runsByThreshold(row, { radius, minContrast = 20 } = {}) {
  const n = row.length;
  if (n < 3) return [n];
  const s = smooth(row);
  const r = radius ?? defaultRadius(n);
  const lo = slidingExtreme(s, r, false);
  const hi = slidingExtreme(s, r, true);
  const thr = new Float32Array(n);
  const dark = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) {
    thr[i] = (lo[i] + hi[i]) / 2;
    dark[i] = hi[i] - lo[i] >= minContrast && s[i] < thr[i] ? 1 : 0;
  }
  const runs = [];
  let last = 0;
  if (dark[0]) runs.push(0);
  for (let i = 1; i < n; i += 1) {
    if (dark[i] === dark[i - 1]) continue;
    // s[i-1] と s[i] の間で、しきい値を横切る位置
    const t = thr[i];
    const d = s[i] - s[i - 1];
    const f = Math.abs(d) > 1e-6 ? Math.min(1, Math.max(0, (t - s[i - 1]) / d)) : 0.5;
    const pos = i - 1 + f;
    runs.push(pos - last);
    last = pos;
  }
  runs.push(n - last);
  return runs;
}

// 方法2: 明るさが急に変わる所（傾きの山）を境目にする。ぼけた写真に強い
export function runsByEdges(row, { radius, minGrad = 8, rel = 0.15 } = {}) {
  const n = row.length;
  if (n < 5) return [n];
  const s = smooth(row);
  const grad = new Float32Array(n);
  const mag = new Float32Array(n);
  let globalMax = 0;
  for (let i = 1; i < n - 1; i += 1) {
    grad[i] = s[i + 1] - s[i - 1];
    mag[i] = Math.abs(grad[i]);
    if (mag[i] > globalMax) globalMax = mag[i];
  }
  const localMax = slidingExtreme(mag, radius ?? defaultRadius(n), true);
  const floor = Math.max(minGrad, globalMax * 0.08);
  const edges = []; // { pos, sign, a }（sign -1 = 白→黒）
  for (let i = 2; i < n - 2; i += 1) {
    const a = mag[i];
    if (a < floor || a < localMax[i] * rel || a < mag[i - 1] || a <= mag[i + 1]) continue;
    const sign = grad[i] < 0 ? -1 : 1;
    const p = mag[i - 1];
    const q = mag[i + 1];
    const den = p - 2 * a + q;
    const pos = i + (den < 0 ? (0.5 * (p - q)) / den : 0);
    const prev = edges[edges.length - 1];
    if (prev && prev.sign === sign) {
      if (a > prev.a) edges[edges.length - 1] = { pos, sign, a };
      continue;
    }
    edges.push({ pos, sign, a });
  }
  const runs = [];
  if (edges.length && edges[0].sign === 1) runs.push(0); // 黒から始まっている
  let last = 0;
  for (const e of edges) {
    runs.push(e.pos - last);
    last = e.pos;
  }
  runs.push(n - last);
  return runs;
}

// 明るさの1列から読めた番号
// ざらつきを消すために、もう少し強くぼかした列（大きく写ったバーコード用）
function blurRow(row, sigma) {
  const r = Math.ceil(sigma * 2.5);
  const kern = [];
  let ks = 0;
  for (let i = -r; i <= r; i += 1) {
    const v = Math.exp(-(i * i) / (2 * sigma * sigma));
    kern.push(v);
    ks += v;
  }
  const n = row.length;
  const out = new Float32Array(n);
  for (let x = 0; x < n; x += 1) {
    let s = 0;
    for (let i = -r; i <= r; i += 1) s += row[Math.min(n - 1, Math.max(0, x + i))] * kern[i + r];
    out[x] = s / ks;
  }
  return out;
}

// 明るさの1列から読めた番号
export function decodeLine(row) {
  const found = new Set();
  const tryRuns = (runs) => {
    for (const code of decodeRuns(runs)) found.add(code);
    for (const code of decodeRuns(reverseRuns(runs))) found.add(code);
  };
  tryRuns(runsByThreshold(row));
  tryRuns(runsByEdges(row));
  if (!found.size) {
    const soft = blurRow(row, 1.5);
    tryRuns(runsByThreshold(soft));
    tryRuns(runsByEdges(soft));
  }
  return [...found];
}

// ---- 画像 ----

// RGBA → 明るさ（0〜255）
export function lumaFromRgba(rgba, width, height) {
  const out = new Uint8Array(width * height);
  for (let i = 0, j = 0; i < out.length; i += 1, j += 4) out[i] = (rgba[j] * 77 + rgba[j + 1] * 150 + rgba[j + 2] * 29) >> 8;
  return out;
}

// 前後 half 行の平均（縦の線はそのまま、ざらつきは減る）
function rowAt(luma, width, height, y, half) {
  const out = new Float32Array(width);
  const y0 = Math.max(0, y - half);
  const y1 = Math.min(height - 1, y + half);
  for (let yy = y0; yy <= y1; yy += 1) {
    const base = yy * width;
    for (let x = 0; x < width; x += 1) out[x] += luma[base + x];
  }
  const k = 1 / (y1 - y0 + 1);
  for (let x = 0; x < width; x += 1) out[x] *= k;
  return out;
}

function colAt(luma, width, height, x, half) {
  const out = new Float32Array(height);
  const x0 = Math.max(0, x - half);
  const x1 = Math.min(width - 1, x + half);
  for (let y = 0; y < height; y += 1) {
    const base = y * width;
    let s = 0;
    for (let xx = x0; xx <= x1; xx += 1) s += luma[base + xx];
    out[y] = s / (x1 - x0 + 1);
  }
  return out;
}

/**
 * 画像の何本かの横線（cols を指定すれば縦線も）を読んで、番号ごとに読めた本数を返す（多い順）
 * @returns {{code:string, count:number}[]}
 */
export function scanLuma(luma, width, height, { rows = 12, cols = 0, span = 0.7, average = 3 } = {}) {
  const counts = new Map();
  const add = (codes) => {
    for (const c of codes) counts.set(c, (counts.get(c) || 0) + 1);
  };
  const lines = (n, size) => {
    const out = [];
    if (n <= 0 || size <= 0) return out;
    const from = (size * (1 - span)) / 2;
    for (let k = 0; k < n; k += 1) out.push(Math.round(from + (size * span * (k + 0.5)) / n));
    return out;
  };
  for (const y of lines(rows, height)) add(decodeLine(rowAt(luma, width, height, y, average)));
  for (const x of lines(cols, width)) add(decodeLine(colAt(luma, width, height, x, average)));
  return [...counts].map(([code, count]) => ({ code, count })).sort((a, b) => b.count - a.count);
}

/**
 * 何回か続けて同じ番号が読めたら決める（読み違いを防ぐ）
 * 1枚の画像の中で need 本以上読めたら、その場で決める
 */
export function createVoter({ need = 2 } = {}) {
  const votes = new Map();
  return {
    add(results) {
      for (const { code, count } of results) {
        const n = (votes.get(code) || 0) + count;
        votes.set(code, n);
        if (n >= need) return code;
      }
      return null;
    },
    reset() {
      votes.clear();
    },
  };
}
