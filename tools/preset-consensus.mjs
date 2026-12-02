// 調査で集めた公開 EQ プリセットを周波数特性に直し、タイトルごとの合意(重み付き中央値)を求める。
import { readFileSync, readdirSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { bandResponse, logGrid } from '../js/dsp.js';
import { FILTER } from '../js/protocol.js';

export const GRID = logGrid(20, 20000, 6);                 // 1/6 オクターブ
const TYPE = { PK: FILTER.Peak, LS: FILTER.LS, LSC: FILTER.LS, HS: FILTER.HS, HSC: FILTER.HS, HP: FILTER.HPF, LP: FILTER.LPF };
const WEIGHT = { high: 3, medium: 2, low: 1 };
const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : null);

// 1 プリセット → GRID 上の dB(200 Hz〜8 kHz の平均を 0 に揃える)。数値が足りなければ null
export function presetCurve(preset) {
  const fs = (preset.filters ?? []).filter(f => num(f.freqHz) && num(f.gainDb) !== null);
  if (fs.length < 2) return null;
  const sum = GRID.map(() => 0);
  const geq = fs.every(f => !f.type || /GEQ/i.test(f.type) || !num(f.q));
  if (geq) {
    // グラフィック EQ: バンド間を対数周波数で直線補間
    const pts = fs.map(f => [Math.log(f.freqHz), f.gainDb]).sort((a, b) => a[0] - b[0]);
    GRID.forEach((g, i) => {
      const x = Math.log(g);
      if (x <= pts[0][0]) sum[i] = pts[0][1];
      else if (x >= pts.at(-1)[0]) sum[i] = pts.at(-1)[1];
      else { const k = pts.findIndex(p => p[0] > x); const [x0, y0] = pts[k - 1], [x1, y1] = pts[k]; sum[i] = y0 + (y1 - y0) * (x - x0) / (x1 - x0); }
    });
  } else {
    for (const f of fs) {
      const type = TYPE[String(f.type ?? 'PK').toUpperCase()] ?? FILTER.Peak;
      const q = num(f.q) ?? (type === FILTER.Peak ? 1.41 : 0.7);
      bandResponse({ type, freq: f.freqHz, gain: type === FILTER.HPF || type === FILTER.LPF ? 0 : f.gainDb, q }, GRID).forEach((v, i) => { sum[i] += v; });
    }
  }
  let s = 0, n = 0;
  GRID.forEach((g, i) => { if (g >= 200 && g <= 8000) { s += sum[i]; n++; } });
  return sum.map(v => Math.max(-15, Math.min(15, v - s / n)));     // 極端な値(+15 dB など)は頭打ちにする
}

function weightedMedian(pairs) {
  const sorted = pairs.slice().sort((a, b) => a[0] - b[0]);
  const total = sorted.reduce((s, p) => s + p[1], 0);
  let acc = 0;
  for (const [v, w] of sorted) { acc += w; if (acc >= total / 2) return v; }
  return sorted.at(-1)[0];
}

export function consensus(research) {
  const used = [];
  for (const p of research.publishedEqPresets ?? []) {
    const curve = presetCurve(p);
    if (!curve) continue;
    // そのタイトル専用でない(汎用 FPS 向け)プリセットは重みを半分にする
    const generic = /generic|general|all fps|not .*specific|汎用/i.test(`${p.name} ${p.comment ?? ''}`);
    used.push({ name: p.name, author: p.author, url: p.url, reliability: p.reliability ?? 'low', weight: (WEIGHT[p.reliability] ?? 1) * (generic ? 0.5 : 1), curve });
  }
  if (!used.length) return { used, median: null, spread: null };
  const median = GRID.map((_, i) => weightedMedian(used.map(u => [u.curve[i], u.weight])));
  const spread = GRID.map((_, i) => { const v = used.map(u => u.curve[i]); return Math.max(...v) - Math.min(...v); });
  return { used, median, spread };
}

export function loadResearch() {
  const dir = new URL('../analysis/research/', import.meta.url);
  const out = {};
  for (const f of readdirSync(dir)) {
    if (!f.endsWith('.json') || f === 't71-surround.json') continue;
    const j = JSON.parse(readFileSync(new URL(f, dir), 'utf8').replace(/^﻿/, ''));
    out[j.id ?? f.slice(0, -5)] = j;
  }
  return out;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const at = [31, 63, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
  const idx = at.map(f => GRID.reduce((b, g, i) => (Math.abs(Math.log(g / f)) < Math.abs(Math.log(GRID[b] / f)) ? i : b), 0));
  console.log('title      presets(used/all)  ' + at.map(f => String(f).padStart(6)).join(''));
  for (const [id, r] of Object.entries(loadResearch())) {
    const c = consensus(r);
    console.log(id.padEnd(10), `${c.used.length}/${(r.publishedEqPresets ?? []).length}`.padEnd(18), c.median ? idx.map(i => c.median[i].toFixed(1).padStart(6)).join('') : '  (数値つきプリセットなし)');
    if (c.median) console.log(' '.repeat(11) + 'ばらつき(最大-最小)'.padEnd(12), idx.map(i => c.spread[i].toFixed(0).padStart(6)).join(''));
    for (const u of c.used) console.log(`     - [${u.reliability}/${u.weight}] ${String(u.name).slice(0, 44)} (${String(u.author ?? '').slice(0, 24)})`);
  }
}
