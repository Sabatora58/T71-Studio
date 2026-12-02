// 画面共通の道具: 要素生成、通知、グラフ描画、ファイル入出力、アプリ全体の状態。
import { Library } from '../profiles.js';

// h('div', { class: 'row', onclick: fn }, child, ...) 形式の要素生成
export function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v === false || v === null || v === undefined) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'value' || k === 'checked' || k === 'disabled' || k === 'hidden' || k === 'selected') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

export function toast(message, kind = 'info', ms) {
  const el = h('div', { class: `toast ${kind === 'error' ? 'err' : kind === 'ok' ? 'ok' : ''}` }, message);
  document.getElementById('toasts').append(el);
  setTimeout(() => el.remove(), ms ?? (kind === 'error' ? 9000 : 4000));
}

// 失敗をかならず画面に出す。ボタンは処理中だけ無効にする。
export async function run(button, fn, okMessage) {
  const prev = button?.disabled;
  if (button) button.disabled = true;
  try {
    const r = await fn();
    if (okMessage) toast(typeof okMessage === 'function' ? okMessage(r) : okMessage, 'ok');
    return r;
  } catch (e) {
    console.error(e);
    toast(e?.message ?? String(e), 'error');
    return undefined;
  } finally { if (button) button.disabled = prev ?? false; }
}

export const app = {
  device: null,                 // 接続中の T71Device(未接続なら null)
  demo: false,
  tab: 'home',
  library: new Library(localStorage),
  correction: loadJson('t71studio.correction.v1'),   // ヘッドホン補正の結果 { label, source, target, channels:[L,R] }
  listeners: new Set(),         // 再描画が必要なときに呼ぶ
  refresh() { for (const fn of this.listeners) fn(); },
};

export function loadJson(key) { try { return JSON.parse(localStorage.getItem(key) ?? 'null'); } catch { return null; } }
export function saveJson(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* 保存できなくても続行 */ } }

export function download(fileName, text, mime = 'application/json') {
  const url = URL.createObjectURL(new Blob([text], { type: `${mime};charset=utf-8` }));
  const a = h('a', { href: url, download: fileName.replace(/[\\/:*?"<>|]/g, '_') });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

// ファイル選択ダイアログ。戻り値: [{ name, text }]
export function pickFiles({ accept = '', multiple = false } = {}) {
  return new Promise(resolve => {
    const input = document.getElementById('filePicker');
    input.value = ''; input.accept = accept; input.multiple = multiple;
    input.onchange = async () => {
      const out = [];
      for (const f of input.files) out.push({ name: f.name, text: await f.text() });
      resolve(out);
    };
    input.oncancel = () => resolve([]);
    input.click();
  });
}

export const clone = v => JSON.parse(JSON.stringify(v));
export const fmtDb = v => `${v > 0 ? '+' : ''}${(Math.round(v * 10) / 10).toFixed(1)} dB`;

// ---------------------------------------------------------------- 周波数特性グラフ(横軸: 対数 20 Hz〜20 kHz)
const F_MIN = 20, F_MAX = 20000;
const GRID_F = [20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000];
const fLabel = f => (f >= 1000 ? `${f / 1000}k` : String(f));

/**
 * series: [{ freqs, db, color, width, dash, fill }]。yRange 省略時はデータに合わせて 6 dB 刻みで決める。
 */
export function drawGraph(canvas, series, { yMin, yMax, yStep } = {}) {
  const dpr = window.devicePixelRatio || 1;
  const W = canvas.clientWidth || 600, H = canvas.clientHeight || 260;
  canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
  const g = canvas.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, W, H);
  const padL = 40, padR = 10, padT = 10, padB = 22;
  const all = series.flatMap(s => s.db.filter((v, i) => Number.isFinite(v) && s.freqs[i] >= F_MIN && s.freqs[i] <= F_MAX));
  if (yMin === undefined || yMax === undefined) {
    const lo = all.length ? Math.min(...all, -3) : -12, hi = all.length ? Math.max(...all, 3) : 12;
    yMin = Math.floor((lo - 1) / 6) * 6; yMax = Math.ceil((hi + 1) / 6) * 6;
  }
  yStep ??= (yMax - yMin) > 36 ? 12 : (yMax - yMin) > 18 ? 6 : 3;
  const x = f => padL + (Math.log(f / F_MIN) / Math.log(F_MAX / F_MIN)) * (W - padL - padR);
  const y = v => padT + (1 - (v - yMin) / (yMax - yMin)) * (H - padT - padB);
  g.font = '11px "Segoe UI", sans-serif'; g.lineWidth = 1;
  g.textAlign = 'center'; g.textBaseline = 'top';
  for (const f of GRID_F) {
    g.strokeStyle = '#222222'; g.beginPath(); g.moveTo(x(f), padT); g.lineTo(x(f), H - padB); g.stroke();
    g.fillStyle = '#808080'; g.fillText(fLabel(f), x(f), H - padB + 5);
  }
  g.textAlign = 'right'; g.textBaseline = 'middle';
  for (let v = Math.ceil(yMin / yStep) * yStep; v <= yMax; v += yStep) {
    g.strokeStyle = v === 0 ? '#4a4a4a' : '#222222';
    g.beginPath(); g.moveTo(padL, y(v)); g.lineTo(W - padR, y(v)); g.stroke();
    g.fillStyle = '#808080'; g.fillText(String(v), padL - 6, y(v));
  }
  g.save();
  g.beginPath(); g.rect(padL, padT, W - padL - padR, H - padT - padB); g.clip();
  for (const s of series) {
    g.beginPath();
    let started = false;
    s.freqs.forEach((f, i) => {
      if (f < F_MIN || f > F_MAX || !Number.isFinite(s.db[i])) return;
      if (started) g.lineTo(x(f), y(s.db[i])); else { g.moveTo(x(f), y(s.db[i])); started = true; }
    });
    g.strokeStyle = s.color; g.lineWidth = s.width ?? 2; g.setLineDash(s.dash ?? []);
    g.stroke();
    if (s.fill && started) {
      g.lineTo(x(Math.min(F_MAX, s.freqs.at(-1))), y(0)); g.lineTo(x(Math.max(F_MIN, s.freqs[0])), y(0)); g.closePath();
      g.fillStyle = s.fill; g.fill();
    }
  }
  g.restore(); g.setLineDash([]);
}

export function legend(items) {
  return h('div', { class: 'legend' }, items.map(([color, label]) => h('span', null, h('i', { style: `background:${color}` }), label)));
}

// 要素が画面に入ってから(幅が決まってから)描く
export function graph(drawFn, height = 260) {
  const canvas = h('canvas', { class: 'graph', style: `height:${height}px` });
  const paint = () => { if (canvas.isConnected) drawFn(canvas); };
  requestAnimationFrame(paint);
  const ro = new ResizeObserver(paint);
  ro.observe(canvas);
  canvas.repaint = paint;
  return canvas;
}

export const COLORS = { main: '#e53a32', alt: '#00d67a', ok: '#ffb83e', dim: '#6f6f6f', warn: '#ffd400', pink: '#4fa3ff', fill: 'rgba(229, 58, 50, 0.10)', faint: '#3a3a3a' };
