// 録画解析(analyze-game-audio.mjs の出力)から、足音を聞き取りやすくする EQ カーブを導く。
// 使い方: node tools/derive-eq.mjs analysis/apex.json
//
// 考え方(単位はすべて dB、帯域は 1/3 オクターブ):
//   cue(f)  = 移動中の中央値 − 静止中の中央値   … 自分の移動音(足音)が環境音よりどれだけ目立つか
//   mask(f) = 射撃中の中央値 − 静止中の中央値   … 銃声が環境音をどれだけ上回るか
//   それぞれ 200 Hz〜8 kHz の平均を 0 に揃え、
//   目標カーブ T(f) = CUE_WEIGHT × cue − MASK_WEIGHT × mask を上下限つきで求める。
// EQ は帯域内の「足音対雑音」の比は変えられない。変えられるのは帯域間のバランスだけなので、
// 足音が目立つ帯域へ聴感上の重心を寄せ、雑音が支配する帯域(低音のうなり)を下げる、という設計になる。
// 銃声は鳴っている時間が短い(全体の数 %)ため、mask の重みは小さくしている。
// 重みと上下限は設計上の選択(実測から一意に決まる値ではない)。
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { autoEq } from '../js/dsp.js';
import { FILTER_CODE } from '../js/protocol.js';

export const DERIVE = { cueWeight: 1.0, maskWeight: 0.25, maxBoost: 5, maxCut: 6, fLo: 40, fHi: 12500 };

const meanIn = (bands, v, lo, hi) => { let s = 0, n = 0; bands.forEach((f, i) => { if (f >= lo && f <= hi) { s += v[i]; n++; } }); return s / n; };
const smooth3 = v => v.map((_, i) => (v[Math.max(0, i - 1)] + v[i] + v[Math.min(v.length - 1, i + 1)]) / 3);

export function deriveTarget(analysis, opt = DERIVE) {
  const { bands, classes: c } = analysis;
  if (!c.still || !(c.move || c.fire)) throw new Error('解析結果に still と move(または fire)の両方が必要です');
  const diff = (a, b) => a.p50.map((v, i) => v - b.p50[i]);
  // 操作ログが無い解析(音量で分類)では move が無い。その場合は「静かな場面で相対的に多い帯域」を cue とみなす
  const cueRaw = c.move ? diff(c.move, c.still) : c.still.p50.map((v, i) => v - c.still.meanDb[i]);
  const maskRaw = c.fire ? diff(c.fire, c.still) : bands.map(() => 0);
  const cue = cueRaw.map(v => v - meanIn(bands, cueRaw, 200, 8000));
  const mask = maskRaw.map(v => v - meanIn(bands, maskRaw, 200, 8000));
  let t = smooth3(cue.map((v, i) => opt.cueWeight * v - opt.maskWeight * mask[i]));
  t = t.map(v => Math.min(opt.maxBoost, Math.max(-opt.maxCut, v)));
  // 解析の信頼できる範囲の外は端の値を保ち、最高域は 0 へ戻す(録画の圧縮で高域が削られているため)
  const iLo = bands.findIndex(f => f >= opt.fLo), iHi = bands.findLastIndex(f => f <= opt.fHi);
  t = t.map((v, i) => (i < iLo ? t[iLo] : i > iHi ? t[iHi] * Math.max(0, 1 - (i - iHi) / 2) : v));
  return { bands, target: t.map(v => Math.round(v * 10) / 10), cue: cue.map(v => Math.round(v * 10) / 10), mask: mask.map(v => Math.round(v * 10) / 10) };
}

// 目標カーブを T71 の PEQ(幅広のフィルター数個)で近似する
export function fitTarget(derived, { bands = 7 } = {}) {
  const flat = { freq: derived.bands, db: derived.bands.map(() => 0) };
  const r = autoEq({ freq: derived.bands, db: derived.target.map(v => -v) }, flat,
    { bands, fMin: 30, fMax: 12500, maxBoost: DERIVE.maxBoost, maxCut: DERIVE.maxCut, qMin: 0.5, qMax: 2, trebleWeight: 0.5 });
  return { filters: r.channel.bands.filter(b => b.type !== 0), rms: r.rmsAfter, before: r.rmsBefore };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const analysis = JSON.parse(readFileSync(process.argv[2], 'utf8'));
  const d = deriveTarget(analysis);
  console.log(`${analysis.title}: ${analysis.recordings} recordings, ${analysis.minutes} min, labeling=${analysis.labeling}`);
  console.log('Hz      cue    mask   target');
  d.bands.forEach((f, i) => console.log(String(Math.round(f)).padEnd(8) + String(d.cue[i]).padEnd(7) + String(d.mask[i]).padEnd(7) + d.target[i]));
  const fit = fitTarget(d);
  console.log(`fit: residual ${fit.before.toFixed(2)} -> ${fit.rms.toFixed(2)} dB rms`);
  for (const b of fit.filters) console.log(`  b(${FILTER_CODE[b.type]}, ${b.freq}, ${b.gain}, ${b.q}),`);
}
