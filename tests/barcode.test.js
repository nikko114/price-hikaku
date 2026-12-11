import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  eanCheckDigit, isValidEan, normalizeJan, looksLikeJan, isInStoreCode, eanModules,
  decodeLine, decodeRuns, reverseRuns, runsByThreshold, runsByEdges, scanLuma, lumaFromRgba, createVoter,
} from '../js/barcode.js';

// ---- 合成画像を作る道具 ----
function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    return s / 4294967296;
  };
}
function gauss(rand) {
  let u = 0;
  while (u === 0) u = rand();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rand());
}
function blur1d(src, len, stride, count, sigma) {
  if (!(sigma > 0)) return src;
  const r = Math.ceil(sigma * 3);
  const kern = [];
  let ks = 0;
  for (let i = -r; i <= r; i += 1) {
    const v = Math.exp(-(i * i) / (2 * sigma * sigma));
    kern.push(v);
    ks += v;
  }
  const out = new Float64Array(src.length);
  for (let c = 0; c < count; c += 1) {
    for (let x = 0; x < len; x += 1) {
      let s = 0;
      for (let i = -r; i <= r; i += 1) s += src[c * (stride === 1 ? len : 1) + Math.min(len - 1, Math.max(0, x + i)) * stride] * kern[i + r];
      out[c * (stride === 1 ? len : 1) + x * stride] = s / ks;
    }
  }
  return out;
}
const DARK = 35;
const LIGHT = 215;

// 横1列: module = 1モジュールの幅(px), spread = 線の太り(モジュール。マイナスは細り)
function renderRow(code, { module = 3, offset = 40, blur = 0, noise = 0, gradient = 0, seed = 1, spread = 0 } = {}) {
  const bits = eanModules(code);
  const w = Math.ceil(offset * 2 + bits.length * module);
  const dark = (u) => {
    const mi = Math.floor(u);
    return mi >= 0 && mi < bits.length && bits[mi] === 1;
  };
  const row = new Float64Array(w);
  for (let x = 0; x < w; x += 1) {
    let cov = 0;
    for (let k = 0; k < 8; k += 1) {
      const u = (x + (k + 0.5) / 8 - offset) / module;
      let d = dark(u);
      if (spread > 0 && !d) d = dark(u - spread) || dark(u + spread);
      if (spread < 0 && d) d = dark(u + spread) && dark(u - spread);
      cov += d ? 1 : 0;
    }
    row[x] = LIGHT - ((LIGHT - DARK) * cov) / 8;
  }
  const b = blur1d(row, w, 1, 1, blur * module);
  const rand = rng(seed);
  return Uint8Array.from(b, (v, x) => Math.max(0, Math.min(255, Math.round(v * (1 - (gradient * x) / w) + (noise ? gauss(rand) * noise : 0)))));
}

// 2D: angle = 傾き(度)
function renderImage(code, { module = 3, width = 480, height = 200, angle = 0, barHeight = 140, blur = 0, noise = 0, seed = 1, gradient = 0 } = {}) {
  const bits = eanModules(code);
  const total = bits.length * module;
  const ca = Math.cos((angle * Math.PI) / 180);
  const sa = Math.sin((angle * Math.PI) / 180);
  let img = new Float64Array(width * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let cov = 0;
      for (let k = 0; k < 4; k += 1) {
        const px = x + (k % 2 ? 0.75 : 0.25) - width / 2;
        const py = y + (k < 2 ? 0.25 : 0.75) - height / 2;
        const u = px * ca + py * sa + total / 2;
        const v = -px * sa + py * ca;
        const mi = Math.floor(u / module);
        if (Math.abs(v) < barHeight / 2 && mi >= 0 && mi < bits.length && bits[mi]) cov += 1;
      }
      img[y * width + x] = LIGHT - ((LIGHT - DARK) * cov) / 4;
    }
  }
  if (blur > 0) {
    img = blur1d(img, width, 1, height, blur * module);
    img = blur1d(img, height, width, width, blur * module);
  }
  const rand = rng(seed);
  return Uint8Array.from(img, (v, i) => Math.max(0, Math.min(255, Math.round(v * (1 - (gradient * (i % width)) / width) + (noise ? gauss(rand) * noise : 0)))));
}

function randomCode(rand, len = 13) {
  let body = len === 13 ? '49' : '';
  while (body.length < len - 1) body += Math.floor(rand() * 10);
  return body + eanCheckDigit(body);
}

// ---- 番号 ----
test('チェックデジットと番号の確認', () => {
  assert.equal(eanCheckDigit('490123456789'), 4);
  assert.equal(isValidEan('4901234567894'), true);
  assert.equal(isValidEan('4901234567895'), false);
  assert.equal(isValidEan('49123457'), false);
  assert.equal(isValidEan('96385074'), true); // EAN-8
  assert.equal(isValidEan('123'), false);
  assert.equal(isValidEan(4901234567894), false);
});

test('normalizeJan: 全角・空白・ハイフン・UPC-A', () => {
  assert.equal(normalizeJan('４９０１２３４５６７８９４'), '4901234567894');
  assert.equal(normalizeJan(' 4901234-567894 '), '4901234567894');
  assert.equal(normalizeJan('036000291452'), '0036000291452'); // UPC-A
  assert.equal(normalizeJan('9638-5074'), '96385074');
  assert.equal(normalizeJan('4901234567895'), null);
  assert.equal(normalizeJan('abc'), null);
  assert.equal(normalizeJan(''), null);
  assert.equal(looksLikeJan('4901234567894'), true);
  assert.equal(looksLikeJan('49012'), false);
  assert.equal(looksLikeJan('牛乳'), false);
});

test('isInStoreCode: お店の中だけのバーコード（量り売りなど）', () => {
  const full = (head) => head + eanCheckDigit(head);
  assert.equal(isInStoreCode(full('021234500198')), true);
  assert.equal(isInStoreCode(full('041234500198')), true);
  assert.equal(isInStoreCode(full('200000101010')), true);
  assert.equal(isInStoreCode(full('290000101010')), true);
  assert.equal(isInStoreCode(full('2' + '1'.repeat(6))), true); // EAN-8
  assert.equal(isInStoreCode(full('0' + '1'.repeat(6))), true);
  assert.equal(isInStoreCode('4901234567894'), false);
  assert.equal(isInStoreCode('96385074'), false);
  assert.equal(isInStoreCode(full('4912345')), false);
  assert.equal(isInStoreCode('0036000291452'), false); // UPC-A（アメリカの商品）
  assert.equal(isInStoreCode('4512345678906'), false);
  assert.equal(isInStoreCode(''), false);
  assert.equal(isInStoreCode(null), false);
});

test('eanModules: 長さとガード', () => {
  const b13 = eanModules('4901234567894');
  assert.equal(b13.length, 95);
  assert.equal(b13.slice(0, 3).join(''), '101');
  assert.equal(b13.slice(45, 50).join(''), '01010');
  assert.equal(b13.slice(92).join(''), '101');
  assert.equal(eanModules('96385074').length, 67);
  assert.equal(eanModules('4901234567895'), null);
});

// ---- 1列 ----
test('decodeLine: きれいな線は向きに関係なく読める（EAN-13 / EAN-8 / 先頭0）', () => {
  for (const code of ['4901234567894', '4549131970258', '0036000291452', '96385074', '49123456']) {
    for (const module of [2.5, 3, 4.4, 7]) {
      const row = renderRow(code, { module });
      assert.deepEqual(decodeLine(row), [code], `${code} m${module}`);
      assert.deepEqual(decodeLine(row.slice().reverse()), [code], `${code} m${module} 逆さ`);
    }
  }
});

test('decodeLine: ぼけ・ざらつき・明るさのむら・線の太り細りがあっても読める（読み違いはしない）', () => {
  const rand = rng(42);
  let ok = 0;
  let total = 0;
  for (const module of [2.6, 3.3, 5]) {
    for (const blur of [0, 0.3, 0.45]) {
      for (const spread of [0, 0.2, -0.2]) {
        for (let t = 0; t < 4; t += 1) {
          const code = randomCode(rand, t === 3 ? 8 : 13);
          const row = renderRow(code, { module, blur, spread, noise: 5, gradient: 0.5, offset: 30 + rand() * 20, seed: t + 1 });
          const got = decodeLine(row);
          for (const g of got) assert.equal(g, code, `読み違い: ${code} → ${g}`);
          total += 1;
          if (got.includes(code)) ok += 1;
        }
      }
    }
  }
  assert.ok(ok / total >= 0.9, `読めた割合 ${ok}/${total}`);
});

test('decodeLine: 2つの方法（しきい値・境目）それぞれで読める', () => {
  const row = renderRow('4901234567894', { module: 3.2, blur: 0.25, noise: 3 });
  assert.deepEqual(decodeRuns(runsByThreshold(row)), ['4901234567894']);
  assert.deepEqual(decodeRuns(runsByEdges(row)), ['4901234567894']);
  assert.deepEqual(decodeRuns(reverseRuns(runsByEdges(row.slice().reverse()))), ['4901234567894']);
});

test('decodeLine: バーコードでないもの・壊れたバーコードは読まない', () => {
  const rand = rng(7);
  for (let t = 0; t < 300; t += 1) {
    const row = new Uint8Array(500);
    let x = 0;
    let light = true;
    while (x < row.length) {
      const len = 1 + Math.floor(rand() * 12);
      for (let i = 0; i < len && x < row.length; i += 1, x += 1) row[x] = (light ? 200 : 40) + (rand() - 0.5) * 20;
      light = !light;
    }
    assert.deepEqual(decodeLine(row), []);
  }
  const noise = Uint8Array.from({ length: 600 }, () => 128 + (rand() - 0.5) * 120);
  assert.deepEqual(decodeLine(noise), []);
  // 1本だけ線を消したバーコード
  const row = renderRow('4901234567894', { module: 4 });
  for (let x = 40 + 20 * 4; x < 40 + 22 * 4; x += 1) row[x] = LIGHT;
  for (const g of decodeLine(row)) assert.equal(g, '4901234567894');
});

// ---- 画像 ----
test('scanLuma: 傾いた・ぼけた画像でも何本もの線で読める', () => {
  const rand = rng(3);
  for (const [angle, module, blur, noise] of [[0, 3, 0, 8], [4, 3.5, 0.4, 12], [-7, 4, 0.3, 10], [2, 2.6, 0.2, 6]]) {
    const code = randomCode(rand);
    const img = renderImage(code, { module, angle, blur, noise, gradient: 0.4, seed: 9 });
    const res = scanLuma(img, 480, 200, { rows: 10, average: 6 });
    assert.equal(res[0]?.code, code, `a${angle} m${module}`);
    assert.ok(res[0].count >= 2);
    assert.equal(res.length, 1);
  }
});

test('scanLuma: 縦向きのバーコードは cols で読む', () => {
  const img = renderImage('4901234567894', { module: 3, angle: 90, width: 200, height: 480, barHeight: 140 });
  assert.deepEqual(scanLuma(img, 200, 480, { rows: 6 }), []);
  assert.equal(scanLuma(img, 200, 480, { rows: 0, cols: 8 })[0]?.code, '4901234567894');
});

test('lumaFromRgba', () => {
  const rgba = Uint8ClampedArray.from([255, 255, 255, 255, 0, 0, 0, 255, 255, 0, 0, 255]);
  assert.deepEqual([...lumaFromRgba(rgba, 3, 1)], [255, 0, 76]);
});

test('createVoter: 2回読めたら決める', () => {
  const v = createVoter({ need: 2 });
  assert.equal(v.add([{ code: '4901234567894', count: 1 }]), null);
  assert.equal(v.add([{ code: '49123456', count: 1 }]), null);
  assert.equal(v.add([{ code: '4901234567894', count: 1 }]), '4901234567894');
  v.reset();
  assert.equal(v.add([{ code: '49123456', count: 1 }]), null);
  assert.equal(v.add([{ code: '49123456', count: 3 }]), '49123456');
});
