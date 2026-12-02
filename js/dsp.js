// 周波数特性の計算と、測定データからの自動補正(AutoEQ)。
// 単位: 周波数 Hz、レベル dB、Q は無次元。フィルター種別は protocol.js の FILTER と同じ番号。
import { FILTER, DEFAULT_FC, EQ_LIMITS } from './protocol.js';
import { $t } from './i18n.js';

// 表示・最適化用のサンプリング周波数。T71 は再生中の fs で係数を計算するため、
// 高域(10 kHz 以上)の形は 44.1/48 kHz 再生時にここでの計算とわずかに異なる。
export const DISPLAY_FS = 96000;

export function logGrid(fMin = 20, fMax = 20000, perOctave = 24) {
  const n = Math.round(Math.log2(fMax / fMin) * perOctave);
  return Array.from({ length: n + 1 }, (_, i) => fMin * 2 ** (i / perOctave));
}

// RBJ Audio EQ Cookbook の双二次フィルター係数 [b0,b1,b2,a0,a1,a2]
export function biquad(type, freq, gainDb, q, fs = DISPLAY_FS) {
  if (type === FILTER.Bypass) return [1, 0, 0, 1, 0, 0];
  const f = Math.min(freq, fs * 0.49);
  const w0 = 2 * Math.PI * f / fs, cos = Math.cos(w0), sin = Math.sin(w0);
  const alpha = sin / (2 * Math.max(q, 0.01));
  const A = 10 ** (gainDb / 40);
  switch (type) {
    case FILTER.Peak:
      return [1 + alpha * A, -2 * cos, 1 - alpha * A, 1 + alpha / A, -2 * cos, 1 - alpha / A];
    case FILTER.LS: {
      const s = 2 * Math.sqrt(A) * alpha;
      return [A * ((A + 1) - (A - 1) * cos + s), 2 * A * ((A - 1) - (A + 1) * cos), A * ((A + 1) - (A - 1) * cos - s),
        (A + 1) + (A - 1) * cos + s, -2 * ((A - 1) + (A + 1) * cos), (A + 1) + (A - 1) * cos - s];
    }
    case FILTER.HS: {
      const s = 2 * Math.sqrt(A) * alpha;
      return [A * ((A + 1) + (A - 1) * cos + s), -2 * A * ((A - 1) + (A + 1) * cos), A * ((A + 1) + (A - 1) * cos - s),
        (A + 1) - (A - 1) * cos + s, 2 * ((A - 1) - (A + 1) * cos), (A + 1) - (A - 1) * cos - s];
    }
    case FILTER.LPF:
      return [(1 - cos) / 2, 1 - cos, (1 - cos) / 2, 1 + alpha, -2 * cos, 1 - alpha];
    case FILTER.HPF:
      return [(1 + cos) / 2, -(1 + cos), (1 + cos) / 2, 1 + alpha, -2 * cos, 1 - alpha];
    default:
      throw new RangeError(`unknown filter type ${type}`);
  }
}

export function biquadDb(c, freq, fs = DISPLAY_FS) {
  const w = 2 * Math.PI * freq / fs, c1 = Math.cos(w), c2 = Math.cos(2 * w), s1 = Math.sin(w), s2 = Math.sin(2 * w);
  const nr = c[0] + c[1] * c1 + c[2] * c2, ni = -(c[1] * s1 + c[2] * s2);
  const dr = c[3] + c[4] * c1 + c[5] * c2, di = -(c[4] * s1 + c[5] * s2);
  return 10 * Math.log10(Math.max((nr * nr + ni * ni) / (dr * dr + di * di), 1e-20));
}

export function bandResponse(band, freqs, fs = DISPLAY_FS) {
  if (band.type === FILTER.Bypass) return freqs.map(() => 0);
  const c = biquad(band.type, band.freq, band.gain, band.q, fs);
  return freqs.map(f => biquadDb(c, f, fs));
}

// プリアンプを含めた 1 チャンネル分の合成特性
export function channelResponse(channel, freqs, { includePreGain = true, fs = DISPLAY_FS } = {}) {
  const sum = freqs.map(() => (includePreGain ? channel.preGain ?? 0 : 0));
  for (const band of channel.bands) {
    if (band.type === FILTER.Bypass) continue;
    const r = bandResponse(band, freqs, fs);
    for (let i = 0; i < sum.length; i++) sum[i] += r[i];
  }
  return sum;
}

// クリップを避けるためのプリアンプ値(0 以下、0.1 dB 単位で切り下げ)
export function safePreGain(channel, margin = 0.2) {
  const freqs = logGrid(20, 20000, 24);
  const peak = Math.max(0, ...channelResponse(channel, freqs, { includePreGain: false }));
  return peak <= 0 ? 0 : -Math.ceil((peak + margin) * 10) / 10;
}

// 対数周波数軸での線形補間。範囲外は端の値を使う。
export function interpLog(xs, ys, x) {
  if (x <= xs[0]) return ys[0];
  const n = xs.length;
  if (x >= xs[n - 1]) return ys[n - 1];
  let lo = 0, hi = n - 1;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (xs[mid] <= x) lo = mid; else hi = mid; }
  const t = Math.log(x / xs[lo]) / Math.log(xs[hi] / xs[lo]);
  return ys[lo] + (ys[hi] - ys[lo]) * t;
}
export const resample = (curve, freqs) => freqs.map(f => interpLog(curve.freq, curve.db, f));

// 等間隔の対数グリッド上での移動平均(幅 = オクターブ)
export function smooth(db, perOctave, widthOct) {
  const half = Math.max(0, Math.round(widthOct * perOctave / 2));
  if (!half) return db.slice();
  return db.map((_, i) => {
    let s = 0, n = 0;
    for (let j = Math.max(0, i - half); j <= Math.min(db.length - 1, i + half); j++) { s += db[j]; n++; }
    return s / n;
  });
}

export function mean(freqs, db, fLo, fHi) {
  let s = 0, n = 0;
  freqs.forEach((f, i) => { if (f >= fLo && f <= fHi) { s += db[i]; n++; } });
  return n ? s / n : 0;
}

// REW 形式などのテキスト(周波数 と dB の列)を読む。コメント行・見出し行は無視する。
export function parseCurveText(text) {
  const freq = [], db = [];
  for (const line of String(text).split(/\r?\n/)) {
    const t = line.trim();
    if (!t || /^[*#;"a-zA-Z]/.test(t)) continue;
    const cols = t.split(/[\s,;]+/).map(v => Number(v.replace(',', '.')));
    if (cols.length < 2 || !Number.isFinite(cols[0]) || !Number.isFinite(cols[1]) || cols[0] <= 0) continue;
    freq.push(cols[0]); db.push(cols[1]);
  }
  const order = freq.map((_, i) => i).sort((a, b) => freq[a] - freq[b]);
  const out = { freq: [], db: [] };
  for (const i of order) {
    if (out.freq.length && freq[i] === out.freq[out.freq.length - 1]) continue;
    out.freq.push(freq[i]); out.db.push(db[i]);
  }
  if (out.freq.length < 8) throw new Error($t('周波数特性データとして読めませんでした(有効な行が 8 行未満)'));
  return out;
}

export function averageCurves(curves) {
  const freqs = logGrid(20, 20000, 48);
  const rs = curves.map(c => resample(c, freqs));
  return { freq: freqs, db: freqs.map((_, i) => rs.reduce((s, r) => s + r[i], 0) / rs.length) };
}

const PER_OCT = 24;

function weightedSse(resid, w) { let s = 0; for (let i = 0; i < resid.length; i++) s += w[i] * resid[i] * resid[i]; return s; }

// 1 個のフィルターを固定ステップの座標探索で微調整する。
function refine(band, others, error, freqs, w, lim) {
  const eval_ = b => {
    const r = bandResponse(b, freqs);
    let s = 0;
    for (let i = 0; i < r.length; i++) { const d = error[i] - others[i] - r[i]; s += w[i] * d * d; }
    return s;
  };
  let best = { ...band }, bestErr = eval_(best);
  const fixedShape = band.type !== FILTER.Peak;
  for (const scale of [1, 0.5, 0.25, 0.1]) {
    let improved = true, guard = 0;
    while (improved && guard++ < 40) {
      improved = false;
      const moves = [{ gain: 1.0 * scale }, { gain: -1.0 * scale }];
      if (!fixedShape) moves.push({ fMul: 2 ** (scale / 6) }, { fMul: 2 ** (-scale / 6) }, { qMul: 1 + 0.25 * scale }, { qMul: 1 / (1 + 0.25 * scale) });
      for (const m of moves) {
        const c = { ...best };
        if (m.gain) c.gain = Math.min(lim.maxBoost, Math.max(-lim.maxCut, c.gain + m.gain));
        if (m.fMul) c.freq = Math.min(lim.fHi, Math.max(lim.fLo, c.freq * m.fMul));
        if (m.qMul) c.q = Math.min(c.freq > 6000 ? Math.min(lim.qMax, 3) : lim.qMax, Math.max(lim.qMin, c.q * m.qMul));
        const e = eval_(c);
        if (e < bestErr - 1e-9) { best = c; bestErr = e; improved = true; }
      }
    }
  }
  return best;
}

/**
 * 測定値をターゲットに近づける 10 バンド PEQ を求める。
 * measured / target: { freq:[], db:[] }。戻り値の bands は T71 にそのまま書ける形。
 */
export function autoEq(measured, target, opts = {}) {
  const o = {
    bands: EQ_LIMITS.bands, fMin: 20, fMax: 10000, maxBoost: 6, maxCut: 12,
    qMin: 0.4, qMax: 5, useShelves: true, trebleWeight: 0.25, ...opts,
  };
  const freqs = logGrid(20, 20000, PER_OCT);
  const m = resample(measured, freqs), t = resample(target, freqs);
  let error = freqs.map((_, i) => t[i] - m[i]);
  // レベル合わせ: 中域(300 Hz〜3 kHz)の平均誤差を 0 にする
  const offset = mean(freqs, error, 300, 3000);
  error = error.map(v => v - offset);
  // 測定の細かな凹凸(個体差・装着差)を追いかけないよう平滑化する。高域ほど強くかける。
  const sm6 = smooth(error, PER_OCT, 1 / 6), sm2 = smooth(error, PER_OCT, 1 / 2);
  error = freqs.map((f, i) => (f < 6000 ? sm6[i] : f > 9000 ? sm2[i] : sm6[i] + (sm2[i] - sm6[i]) * ((f - 6000) / 3000)));
  const w = freqs.map(f => (f < o.fMin ? 0 : f <= o.fMax ? 1 : f <= 16000 ? o.trebleWeight : 0));
  const lim = { maxBoost: o.maxBoost, maxCut: o.maxCut, qMin: o.qMin, qMax: o.qMax, fLo: Math.max(20, o.fMin), fHi: Math.min(16000, Math.max(o.fMax, 1000)) };

  const filters = [];
  const totalOf = list => { const s = freqs.map(() => 0); for (const b of list) { const r = bandResponse(b, freqs); for (let i = 0; i < s.length; i++) s[i] += r[i]; } return s; };
  const othersOf = idx => totalOf(filters.filter((_, i) => i !== idx));

  if (o.useShelves) {
    for (const shelf of [{ type: FILTER.LS, freq: 105, gain: 0, q: 0.7 }, { type: FILTER.HS, freq: 10000, gain: 0, q: 0.7 }]) {
      const fitted = refine(shelf, totalOf(filters), error, freqs, w, lim);
      if (Math.abs(fitted.gain) >= 0.5) filters.push(fitted);
    }
  }
  while (filters.length < o.bands) {
    const cur = totalOf(filters);
    const resid = error.map((e, i) => e - cur[i]);
    // 重み付き残差が最大の点を次のフィルターの中心にする
    let pk = -1, pkVal = 0;
    // 中心周波数は補正対象の帯域内に限る(帯域外の誤差はシェルフだけで緩く合わせる)
    for (let i = 0; i < resid.length; i++) {
      if (freqs[i] < lim.fLo || freqs[i] > lim.fHi) continue;
      const v = Math.abs(resid[i]); if (v > pkVal) { pkVal = v; pk = i; }
    }
    if (pk < 0 || pkVal < 0.5) break;
    const g = resid[pk], halfLevel = Math.abs(g) / 2;
    let lo = pk, hi = pk;
    while (lo > 0 && Math.sign(resid[lo - 1]) === Math.sign(g) && Math.abs(resid[lo - 1]) > halfLevel) lo--;
    while (hi < resid.length - 1 && Math.sign(resid[hi + 1]) === Math.sign(g) && Math.abs(resid[hi + 1]) > halfLevel) hi++;
    const bw = Math.max(1 / 6, (hi - lo + 1) / PER_OCT);
    const q = Math.min(lim.qMax, Math.max(lim.qMin, Math.sqrt(2 ** bw) / (2 ** bw - 1)));
    const init = { type: FILTER.Peak, freq: Math.min(lim.fHi, Math.max(lim.fLo, freqs[pk])), gain: Math.min(lim.maxBoost, Math.max(-lim.maxCut, g)), q };
    const fitted = refine(init, cur, error, freqs, w, lim);
    if (Math.abs(fitted.gain) < 0.3) break;             // これ以上は改善しない
    filters.push(fitted);
  }
  for (let pass = 0; pass < 3; pass++) {
    for (let i = 0; i < filters.length; i++) filters[i] = refine(filters[i], othersOf(i), error, freqs, w, lim);
  }

  const kept = filters.filter(b => Math.abs(b.gain) >= 0.2).sort((a, b) => a.freq - b.freq)
    .map(b => ({ type: b.type, freq: Math.round(b.freq), gain: Math.round(b.gain * 10) / 10, q: Math.round(b.q * 1000) / 1000 }));
  const bands = DEFAULT_FC.map((fc, i) => kept[i] ?? { type: FILTER.Bypass, freq: fc, gain: 0, q: 1.414 });
  const channel = { preGain: 0, bands };
  channel.preGain = safePreGain(channel);

  const eqCurve = channelResponse(channel, freqs, { includePreGain: false });
  const rms = arr => { const sw = w.reduce((a, b) => a + b, 0); return Math.sqrt(weightedSse(arr, w) / (sw || 1)); };
  return {
    channel, freqs,
    curves: { measured: m.map(v => v + offset), target: t, corrected: m.map((v, i) => v + offset + eqCurve[i]), eq: eqCurve },
    rmsBefore: rms(error), rmsAfter: rms(error.map((e, i) => e - eqCurve[i])), filterCount: kept.length,
  };
}
