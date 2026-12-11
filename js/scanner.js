// バーコードを読む画面（カメラ・写真・番号の入力）
// scanBarcode() → 読めた番号（JAN 8桁 / 13桁）。閉じたら null
// 読み取りは js/barcode.js（自前）。ブラウザに BarcodeDetector があればそちらを使う
import { html, mount } from './ui.js';
import { icons } from './icons.js';
import { scanLuma, lumaFromRgba, createVoter, normalizeJan, isInStoreCode } from './barcode.js';

const FRAME_INTERVAL_MS = 80;
const MAX_SCAN_WIDTH = 1280; // カメラの画像はこの幅まで縮めて読む
const SLOW_HINT_MS = 7000; // しばらく読めないときに出すヒント
const NATIVE_FORMATS = ['ean_13', 'ean_8', 'upc_a'];

let nativeDetector; // undefined = まだ調べていない ／ null = 使えない
async function getNativeDetector() {
  if (nativeDetector !== undefined) return nativeDetector;
  nativeDetector = null;
  try {
    if ('BarcodeDetector' in window) {
      const formats = await window.BarcodeDetector.getSupportedFormats();
      const use = NATIVE_FORMATS.filter((f) => formats.includes(f));
      if (use.includes('ean_13')) nativeDetector = new window.BarcodeDetector({ formats: use });
    }
  } catch {
    nativeDetector = null;
  }
  return nativeDetector;
}

function codesFromNative(found) {
  const codes = [];
  for (const b of found || []) {
    const code = normalizeJan(b.rawValue);
    if (code && !codes.includes(code)) codes.push(code);
  }
  return codes;
}

function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('画像を読み込めませんでした'));
    };
    img.src = url;
  });
}

function lumaOf(source, sx, sy, sw, sh, w, h, canvas) {
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(source, sx, sy, sw, sh, 0, 0, w, h);
  return lumaFromRgba(ctx.getImageData(0, 0, w, h).data, w, h);
}

/** 写真（ファイル）からバーコードを読む。読めなければ null */
export async function scanImageFile(file) {
  const img = await loadImage(file);
  const detector = await getNativeDetector();
  if (detector) {
    try {
      const codes = codesFromNative(await detector.detect(img));
      if (codes.length) return codes[0];
    } catch {
      /* 自前の読み取りで続ける */
    }
  }
  const w0 = img.naturalWidth || img.width;
  const h0 = img.naturalHeight || img.height;
  const canvas = document.createElement('canvas');
  const tried = new Set();
  // 大きさを変えて何回か（小さく写ったバーコード・ぼけた写真の両方に）
  for (const side of [1400, 900, 2200]) {
    const scale = Math.min(1, side / Math.max(w0, h0));
    const w = Math.max(1, Math.round(w0 * scale));
    const h = Math.max(1, Math.round(h0 * scale));
    if (tried.has(w)) continue;
    tried.add(w);
    const luma = lumaOf(img, 0, 0, w0, h0, w, h, canvas);
    const res = scanLuma(luma, w, h, { rows: 40, cols: 40, span: 0.92, average: 3 });
    if (res.length) return res[0].code;
  }
  return null;
}

export function cameraAvailable() {
  return !!navigator.mediaDevices?.getUserMedia;
}

function cameraErrorText(err) {
  const name = err?.name || '';
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return 'カメラが許可されていません。iPhone の「設定」→ アプリ（Safari）→ カメラ で許可するか、写真から読むか、番号を入力してください';
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'カメラが見つかりません。写真から読むか、番号を入力してください';
  if (name === 'NotReadableError') return 'カメラをほかのアプリが使っています。閉じてからもう一度開いてください';
  return 'カメラを開けませんでした。写真から読むか、番号を入力してください';
}

// お店の中だけのバーコードを読んだときの説明
export const IN_STORE_MESSAGE = 'お店の中だけのバーコードです（量り売りの肉・魚・野菜など、毎回番号が変わります）。商品の登録には使えません';

/**
 * バーコードを読む画面を開く
 * お店の中だけのバーコード（量り売りの肉・野菜など。毎回番号が変わる）は、登録に使えないので受け付けない
 * @param {{title?:string, note?:string}} opts note: 枠の下に出す説明
 * @returns {Promise<string|null>}
 */
export function scanBarcode({ title = 'バーコードを読み取る', note = '' } = {}) {
  return new Promise((resolve) => {
    const dlg = document.createElement('dialog');
    dlg.className = 'scanner';
    dlg.setAttribute('aria-label', title);
    mount(dlg, html`
      <video class="scanner-video" playsinline muted autoplay></video>
      <div class="scanner-frame" data-ref="frame" aria-hidden="true"><span class="scanner-line"></span></div>
      <div class="scanner-top">
        <button type="button" class="scanner-btn is-close" data-act="close">${icons.close}<span>閉じる</span></button>
        <span class="scanner-tools">
          <button type="button" class="scanner-btn" data-act="zoom" hidden aria-label="ズームを切り替える"></button>
          <button type="button" class="scanner-btn" data-act="torch" hidden aria-pressed="false">💡<span>ライト</span></button>
        </span>
      </div>
      <div class="scanner-guide">
        <p class="scanner-title">${title}</p>
        <p class="scanner-msg" data-ref="msg" aria-live="polite">カメラを準備しています…</p>
        ${note ? html`<p class="scanner-note">${note}</p>` : ''}
      </div>
      <div class="scanner-bottom">
        <form class="scanner-type" data-ref="typeForm" hidden>
          <input class="input" data-ref="typeInput" inputmode="numeric" autocomplete="off" placeholder="例: 4901234567894" aria-label="バーコードの番号" maxlength="20" enterkeyhint="done">
          <button type="submit" class="btn is-primary">決定</button>
        </form>
        <div class="scanner-actions">
          <button type="button" class="scanner-btn" data-act="photo">${icons.camera}<span>写真から読む</span></button>
          <button type="button" class="scanner-btn" data-act="type">${icons.keypad}<span>番号を入力</span></button>
        </div>
      </div>
      <input type="file" accept="image/*" data-ref="file" hidden>`);
    document.body.appendChild(dlg);

    const ref = (name) => dlg.querySelector(`[data-ref="${name}"]`);
    const video = dlg.querySelector('video');
    const canvas = document.createElement('canvas');
    const voter = createVoter({ need: 2 });
    let stream = null;
    let timer = 0;
    let finished = false;
    let result = null;
    let startedAt = 0;
    let typing = false;
    let track = null;
    let zoom = null; // { min, max, value }（ズームできるカメラだけ）
    let torch = false;
    let lastRejected = null;

    function setMsg(text, kind = '') {
      const m = ref('msg');
      m.textContent = text;
      m.className = `scanner-msg${kind ? ` is-${kind}` : ''}`;
    }

    function stopCamera() {
      clearTimeout(timer);
      timer = 0;
      if (stream) for (const t of stream.getTracks()) t.stop();
      stream = null;
      track = null;
      video.srcObject = null;
      dlg.classList.remove('is-live');
    }

    async function startCamera() {
      if (!cameraAvailable()) {
        dlg.classList.add('no-camera');
        setMsg('ここではカメラが使えません。写真から読むか、番号を入力してください', 'warn');
        return;
      }
      let s;
      try {
        s = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
        });
      } catch (err) {
        console.warn('カメラを開けません', err);
        dlg.classList.add('no-camera');
        setMsg(cameraErrorText(err), 'warn');
        return;
      }
      if (finished || document.hidden) {
        for (const t of s.getTracks()) t.stop();
        return;
      }
      stream = s;
      video.srcObject = stream;
      try {
        await video.play();
      } catch {
        /* autoplay で再生される */
      }
      track = stream.getVideoTracks()[0];
      setupControls();
      dlg.classList.remove('no-camera');
      dlg.classList.add('is-live');
      if (!typing) setMsg('バーコードを枠に合わせてください');
      startedAt = Date.now();
      timer = setTimeout(tick, FRAME_INTERVAL_MS);
    }

    // ピント・ズーム・ライト（カメラが対応しているときだけ）
    // iPhone の Pro などは近くにピントが合わないので、最初から 2倍にして少し離して読めるようにする
    function setupControls() {
      let caps = null;
      try {
        caps = track?.getCapabilities?.() || null;
      } catch {
        caps = null;
      }
      if (!caps) return;
      const adv = {};
      if (Array.isArray(caps.focusMode) && caps.focusMode.includes('continuous')) adv.focusMode = 'continuous';
      if (caps.zoom && caps.zoom.max >= 1.5) {
        const min = caps.zoom.min || 1;
        zoom = { min, max: caps.zoom.max, value: Math.min(caps.zoom.max, Math.max(min, 2)) };
        adv.zoom = zoom.value;
      }
      if (Object.keys(adv).length) track.applyConstraints({ advanced: [adv] }).catch(() => {});
      const zb = dlg.querySelector('[data-act="zoom"]');
      if (zoom) {
        zb.hidden = false;
        zb.textContent = `${Math.round(zoom.value * 10) / 10}×`;
      }
      const tb = dlg.querySelector('[data-act="torch"]');
      tb.hidden = !caps.torch;
      tb.setAttribute('aria-pressed', 'false');
      torch = false;
    }

    function toggleZoom() {
      if (!zoom || !track) return;
      zoom.value = zoom.value > zoom.min + 0.01 ? zoom.min : Math.min(zoom.max, Math.max(zoom.min, 2));
      track.applyConstraints({ advanced: [{ zoom: zoom.value }] }).catch(() => {});
      dlg.querySelector('[data-act="zoom"]').textContent = `${Math.round(zoom.value * 10) / 10}×`;
    }

    function toggleTorch() {
      if (!track) return;
      torch = !torch;
      track.applyConstraints({ advanced: [{ torch }] }).catch(() => {
        torch = false;
      });
      dlg.querySelector('[data-act="torch"]').setAttribute('aria-pressed', String(torch));
    }

    // 画面の枠に当たる、カメラ画像の範囲（横は見えている幅いっぱい）
    function cropRect() {
      const vw = video.videoWidth;
      const vh = video.videoHeight;
      if (!vw || !vh) return null;
      const box = video.getBoundingClientRect();
      const frame = ref('frame').getBoundingClientRect();
      const scale = Math.max(box.width / vw, box.height / vh); // object-fit: cover
      const ox = box.left + (box.width - vw * scale) / 2;
      const oy = box.top + (box.height - vh * scale) / 2;
      const sx = Math.max(0, (box.left - ox) / scale);
      const sw = Math.min(vw - sx, box.width / scale);
      const pad = frame.height * 0.2;
      const sy = Math.max(0, (frame.top - pad - oy) / scale);
      const sh = Math.min(vh - sy, (frame.height + pad * 2) / scale);
      return sw > 10 && sh > 10 ? { sx, sy, sw, sh } : null;
    }

    async function tick() {
      timer = 0;
      if (finished || !stream) return;
      let code = null;
      try {
        const r = video.readyState >= 2 ? cropRect() : null;
        if (r) {
          const detector = await getNativeDetector();
          if (detector) {
            code = codesFromNative(await detector.detect(video))[0] || null;
          } else {
            const w = Math.min(MAX_SCAN_WIDTH, Math.round(r.sw));
            const h = Math.max(1, Math.round((r.sh * w) / r.sw));
            const luma = lumaOf(video, r.sx, r.sy, r.sw, r.sh, w, h, canvas);
            code = voter.add(scanLuma(luma, w, h, { rows: 10, span: 0.8, average: 4 }));
          }
        }
      } catch (err) {
        console.warn('読み取りに失敗', err);
      }
      if (code && accept(code)) return finish(code);
      if (finished || !stream) return;
      if (!typing && startedAt && Date.now() - startedAt > SLOW_HINT_MS) {
        setMsg('読めないときは、少し離してピントを合わせるか、明るい所で試してください');
        startedAt = 0;
      }
      timer = setTimeout(tick, FRAME_INTERVAL_MS);
    }

    // お店の中だけのバーコードなら、知らせて読み続ける
    function accept(code) {
      if (!isInStoreCode(code)) return true;
      setMsg(IN_STORE_MESSAGE, 'warn');
      if (lastRejected !== code) navigator.vibrate?.([30, 60, 30]);
      lastRejected = code;
      startedAt = 0;
      return false;
    }

    function finish(code) {
      if (finished) return;
      finished = true;
      // 読めた瞬間の画面を止めて見せる（カメラは閉じるときに止める）
      clearTimeout(timer);
      timer = 0;
      video.pause();
      result = code;
      dlg.classList.add('is-found');
      setMsg(`読み取りました: ${code}`, 'ok');
      navigator.vibrate?.(40);
      setTimeout(() => dlg.open && dlg.close(), 350);
    }

    async function readPhoto(file) {
      setMsg('写真を読んでいます…');
      try {
        const code = await scanImageFile(file);
        if (code) {
          if (accept(code)) finish(code);
        } else setMsg('この写真からはバーコードを読めませんでした。バーコードが大きく、ぼけずに写るように撮ってください', 'warn');
      } catch (err) {
        console.warn(err);
        setMsg('この写真は読み込めませんでした', 'warn');
      }
    }

    const onVisibility = () => {
      if (finished) return;
      if (document.hidden) stopCamera();
      else if (!stream) startCamera();
    };
    document.addEventListener('visibilitychange', onVisibility);

    dlg.addEventListener('close', () => {
      finished = true;
      stopCamera();
      document.removeEventListener('visibilitychange', onVisibility);
      dlg.remove();
      resolve(result);
    });

    dlg.addEventListener('click', (e) => {
      const act = e.target.closest('[data-act]')?.dataset.act;
      if (act === 'close') dlg.close();
      else if (act === 'zoom') toggleZoom();
      else if (act === 'torch') toggleTorch();
      else if (act === 'photo') ref('file').click();
      else if (act === 'type') {
        typing = ref('typeForm').hidden; // 押すたびに出す・しまう
        ref('typeForm').hidden = !typing;
        if (typing) {
          setMsg('バーコードの下の数字（8桁か13桁）を入れてください');
          ref('typeInput').focus();
        }
      }
    });

    dlg.addEventListener('change', (e) => {
      if (e.target.dataset.ref !== 'file') return;
      const file = e.target.files && e.target.files[0];
      e.target.value = '';
      if (file) readPhoto(file);
    });

    dlg.addEventListener('submit', (e) => {
      e.preventDefault();
      const code = normalizeJan(ref('typeInput').value);
      if (code) {
        if (accept(code)) finish(code);
      } else setMsg('番号が正しくありません。バーコードの下の数字（8桁か13桁）を、そのまま入れてください', 'warn');
    });

    dlg.showModal();
    startCamera();
  });
}
