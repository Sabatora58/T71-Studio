// ゲームのプレイ録画から音声を取り出し、場面ごとの周波数分布を求める。
//
// 使い方:
//   node tools/analyze-game-audio.mjs --title apex --out analysis/apex.json [--max-minutes 120] <録画フォルダーまたはファイル>...
//
// 場面の分け方:
//   A) Apex Session Recorder の録画フォルダー(01_Video/apex_record.mp4 と 03_Logs/input_log.csv)がある場合
//      操作ログ(120 Hz)で分類する。
//        fire  : 射撃ボタンを押している(自分の銃声)
//        move  : 左スティックを大きく倒している・射撃していない(自分の足音 + 環境音)
//        still : 左スティックが中立・直前 1.5 秒も射撃していない(環境音 + 遠くの音)
//   B) 動画・音声ファイルだけの場合
//      音量で分類する。loud = 上位 10%(銃声・爆発)、quiet = 20〜60 パーセンタイル(環境音・足音など)
//
// 必要なもの: ffmpeg(PATH にあること)。ゲームのファイルは読まない(録画された音声だけを使う)。
import { spawn } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const FS = 48000, N = 8192, HOP = 4096;                 // 周波数分解能 5.9 Hz、1 フレーム 85 ms
const FRAME_S = HOP / FS;
// 1/3 オクターブ帯域(中心 25 Hz〜20 kHz、30 本)
export const BANDS = Array.from({ length: 30 }, (_, i) => 1000 * 2 ** ((i - 16) / 3));
const EDGES = BANDS.map(fc => [fc * 2 ** (-1 / 6), fc * 2 ** (1 / 6)]);

// ---------------------------------------------------------------- FFT(基数 2、実数入力のパワースペクトル)
const COS = new Float64Array(N / 2), SIN = new Float64Array(N / 2), REV = new Uint32Array(N);
for (let i = 0; i < N / 2; i++) { COS[i] = Math.cos(2 * Math.PI * i / N); SIN[i] = Math.sin(2 * Math.PI * i / N); }
for (let i = 0, bits = Math.log2(N); i < N; i++) { let r = 0; for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b); REV[i] = r; }
const WIN = Float64Array.from({ length: N }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N));
const WIN_POWER = WIN.reduce((s, w) => s + w * w, 0);
const re = new Float64Array(N), im = new Float64Array(N);

export function powerSpectrum(x, offset, out) {
  for (let i = 0; i < N; i++) { re[REV[i]] = x[offset + i] * WIN[i]; im[REV[i]] = 0; }
  for (let size = 2; size <= N; size <<= 1) {
    const half = size >> 1, step = N / size;
    for (let s = 0; s < N; s += size) {
      for (let k = 0; k < half; k++) {
        const c = COS[k * step], sn = SIN[k * step], a = s + k, b = a + half;
        const tr = re[b] * c + im[b] * sn, ti = im[b] * c - re[b] * sn;
        re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
      }
    }
  }
  for (let k = 0; k <= N / 2; k++) out[k] = (re[k] * re[k] + im[k] * im[k]) / WIN_POWER;
  return out;
}
const BIN_RANGE = EDGES.map(([lo, hi]) => [Math.max(1, Math.ceil(lo * N / FS)), Math.min(N / 2, Math.floor(hi * N / FS))]);
function bandPowers(spec, out, at) {
  for (let b = 0; b < BANDS.length; b++) {
    let s = 0;
    const [lo, hi] = BIN_RANGE[b];
    for (let k = lo; k <= hi; k++) s += spec[k];
    out[at + b] = s;
  }
}

// ---------------------------------------------------------------- 入力の列挙
const MEDIA = /\.(mp4|mkv|mov|webm|wav|flac|mp3|m4a|ogg)$/i;
function collect(path, out) {
  const p = resolve(path);
  if (!existsSync(p)) { console.error('見つかりません:', p); return; }
  if (statSync(p).isFile()) { if (MEDIA.test(p)) out.push({ media: p, log: null, events: null }); return; }
  const video = join(p, '01_Video', 'apex_record.mp4'), log = join(p, '03_Logs', 'input_log.csv');
  if (existsSync(video)) { out.push({ media: video, log: existsSync(log) ? log : null, events: join(p, '03_Logs', 'game_events.jsonl') }); return; }
  for (const name of readdirSync(p).sort()) collect(join(p, name), out);
}

// 操作ログ → フレームごとの分類(0=対象外 1=still 2=move 3=fire)
function labelsFromLog(logPath, eventsPath, nFrames) {
  const lines = readFileSync(logPath, 'utf8').split(/\r?\n/);
  const head = lines[0].split(',');
  const col = name => head.indexOf(name);
  const cT = col('time_ms'), cMag = col('left_mag'), cFire = col('fire'), cFireV = col('fire_value');
  if (cT < 0 || cMag < 0 || (cFire < 0 && cFireV < 0)) return null;
  const mag = new Float32Array(nFrames), cnt = new Uint16Array(nFrames), fire = new Uint8Array(nFrames);
  for (let i = 1; i < lines.length; i++) {
    const c = lines[i].split(',');
    const t = Number(c[cT]) / 1000;
    if (!Number.isFinite(t)) continue;
    // フレーム f は時刻 [f*HOP, f*HOP+N) の音を含む。中心で割り当てる
    const f = Math.round((t - N / 2 / FS) / FRAME_S);
    if (f < 0 || f >= nFrames) continue;
    mag[f] += Number(c[cMag]) || 0; cnt[f]++;
    if ((cFire >= 0 && c[cFire] === '1') || (cFireV >= 0 && Number(c[cFireV]) > 0.5)) fire[f] = 1;
  }
  // 試合中(match_start〜match_end)だけを対象にする。記録が無ければ全体
  let t0 = 0, t1 = Infinity;
  try {
    for (const l of readFileSync(eventsPath, 'utf8').split(/\r?\n/)) {
      if (!l.trim()) continue;
      const e = JSON.parse(l);
      if (e.type === 'match_start') t0 = (e.video_time_ms ?? 0) / 1000;
      if (e.type === 'match_end') t1 = (e.video_time_ms ?? Infinity) / 1000;
    }
  } catch { /* イベント無し */ }
  const labels = new Uint8Array(nFrames);
  const tail = Math.round(1.5 / FRAME_S);                 // 銃声の残響を still / move に混ぜない
  let sinceFire = tail + 1;
  for (let f = 0; f < nFrames; f++) {
    const t = f * FRAME_S;
    const firing = fire[f] || fire[f - 1] || fire[f + 1];
    sinceFire = firing ? 0 : sinceFire + 1;
    if (t < t0 || t > t1 || !cnt[f]) continue;
    const m = mag[f] / cnt[f];
    if (firing) labels[f] = 3;
    else if (sinceFire <= tail) labels[f] = 0;
    else if (m > 0.6) labels[f] = 2;
    else if (m < 0.15) labels[f] = 1;
  }
  return labels;
}

// ---------------------------------------------------------------- 1 本の録画を処理
function decode(media, maxSeconds) {
  return new Promise((resolvePromise, reject) => {
    const args = ['-v', 'error', '-i', media, '-vn', '-ac', '2', '-ar', String(FS), ...(Number.isFinite(maxSeconds) ? ['-t', String(maxSeconds)] : []), '-f', 'f32le', '-'];
    const ff = spawn('ffmpeg', args, { stdio: ['ignore', 'pipe', 'pipe'] });
    const chunks = []; let err = '';
    ff.stdout.on('data', d => chunks.push(d));
    ff.stderr.on('data', d => { err += d; });
    ff.on('error', reject);
    ff.on('close', code => {
      if (code !== 0 && !chunks.length) return reject(new Error(`ffmpeg が失敗しました: ${err.slice(0, 300)}`));
      const buf = Buffer.concat(chunks);
      resolvePromise(new Float32Array(buf.buffer, buf.byteOffset, Math.floor(buf.length / 4)));
    });
  });
}

async function analyzeOne(item, maxSeconds) {
  const pcm = await decode(item.media, maxSeconds);
  const n = pcm.length >> 1;
  const nFrames = Math.max(0, Math.floor((n - N) / HOP) + 1);
  const mid = new Float64Array(n), side = new Float64Array(n);
  for (let i = 0; i < n; i++) { const l = pcm[2 * i], r = pcm[2 * i + 1]; mid[i] = (l + r) / 2; side[i] = (l - r) / 2; }
  const nb = BANDS.length;
  const total = new Float32Array(nFrames * nb), sideP = new Float32Array(nFrames * nb), level = new Float32Array(nFrames);
  const specM = new Float64Array(N / 2 + 1), specS = new Float64Array(N / 2 + 1), bm = new Float64Array(nb), bs = new Float64Array(nb);
  for (let f = 0; f < nFrames; f++) {
    bandPowers(powerSpectrum(mid, f * HOP, specM), bm, 0);
    bandPowers(powerSpectrum(side, f * HOP, specS), bs, 0);
    let sum = 0;
    for (let b = 0; b < nb; b++) { const p = bm[b] + bs[b]; total[f * nb + b] = p; sideP[f * nb + b] = bs[b]; sum += p; }
    level[f] = sum;
  }
  let labels = item.log ? labelsFromLog(item.log, item.events, nFrames) : null;
  const mode = labels ? 'input-log' : 'loudness';
  if (!labels) {
    // 音量による分類。無音に近いフレーム(ロード画面など)は除く
    const sorted = Float32Array.from(level).sort();
    const q = p => sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))];
    const floor = q(0.05), qLo = q(0.2), qHi = q(0.6), loud = q(0.9);
    labels = new Uint8Array(nFrames);
    for (let f = 0; f < nFrames; f++) {
      if (level[f] <= floor || level[f] < 1e-10) continue;
      if (level[f] >= loud) labels[f] = 3; else if (level[f] >= qLo && level[f] <= qHi) labels[f] = 1;
    }
  }
  return { nFrames, total, sideP, labels, mode, seconds: n / FS };
}

// ---------------------------------------------------------------- 集計
const dB = p => 10 * Math.log10(Math.max(p, 1e-20));
function summarize(rows) {                                // rows: Float32Array[](各 30 帯域のパワー)
  const nb = BANDS.length, n = rows.length;
  const mean = new Float64Array(nb);
  const cols = Array.from({ length: nb }, () => new Float32Array(n));
  rows.forEach((r, i) => { for (let b = 0; b < nb; b++) { mean[b] += r[b] / n; cols[b][i] = r[b]; } });
  const pct = p => cols.map(c => { const s = Float32Array.from(c).sort(); return dB(s[Math.min(n - 1, Math.floor(p * n))]); });
  return { frames: n, seconds: Math.round(n * FRAME_S), meanDb: Array.from(mean, dB), p10: pct(0.1), p50: pct(0.5), p90: pct(0.9) };
}

async function main() {
  const argv = process.argv.slice(2);
  const opt = { title: 'unknown', out: null, maxMinutes: 120 };
  const paths = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--title') opt.title = argv[++i];
    else if (argv[i] === '--out') opt.out = argv[++i];
    else if (argv[i] === '--max-minutes') opt.maxMinutes = Number(argv[++i]);
    else paths.push(argv[i]);
  }
  const items = [];
  for (const p of paths) collect(p, items);
  if (!items.length) { console.error('解析できる録画が見つかりませんでした'); process.exit(1); }
  const classes = { still: [], move: [], fire: [] }, sideRows = { still: [], move: [], fire: [] };
  const NAMES = [null, 'still', 'move', 'fire'];
  let seconds = 0, used = 0; const modes = new Set();
  const nb = BANDS.length;
  for (const item of items) {
    const left = opt.maxMinutes * 60 - seconds;
    if (left <= 30) break;
    let r;
    try { r = await analyzeOne(item, left); } catch (e) { console.error('  スキップ:', e.message); continue; }
    if (r.nFrames < 50) continue;
    seconds += r.seconds; used++; modes.add(r.mode);
    for (let f = 0; f < r.nFrames; f++) {
      const name = NAMES[r.labels[f]];
      if (!name) continue;
      classes[name].push(r.total.subarray(f * nb, (f + 1) * nb));
      sideRows[name].push(r.sideP.subarray(f * nb, (f + 1) * nb));
    }
    process.stdout.write(`\r  ${used} 本 / ${(seconds / 60).toFixed(1)} 分  still ${classes.still.length} move ${classes.move.length} fire ${classes.fire.length} フレーム   `);
  }
  process.stdout.write('\n');
  const result = {
    schema: 't71studio-game-audio-analysis', version: 1, title: opt.title, analyzedAt: new Date().toISOString(),
    recordings: used, minutes: Math.round(seconds / 6) / 10, labeling: [...modes].join('+'),
    fftSize: N, sampleRate: FS, bands: BANDS.map(f => Math.round(f * 10) / 10), classes: {},
  };
  for (const name of Object.keys(classes)) {
    if (classes[name].length < 100) continue;
    const s = summarize(classes[name]);
    const sd = summarize(sideRows[name]);
    // 左右差成分(サイド)が全体に占める割合。方向の手がかりがどの帯域にあるかの目安
    s.sideShareDb = s.meanDb.map((v, b) => Math.round((sd.meanDb[b] - v) * 10) / 10);
    for (const k of ['meanDb', 'p10', 'p50', 'p90']) s[k] = s[k].map(v => Math.round(v * 10) / 10);
    result.classes[name] = s;
  }
  if (opt.out) { mkdirSync(dirname(resolve(opt.out)), { recursive: true }); writeFileSync(opt.out, JSON.stringify(result, null, 1)); console.log('保存:', opt.out); }
  const c = result.classes;
  console.log(`title=${result.title} recordings=${used} minutes=${result.minutes} labeling=${result.labeling}`);
  console.log('band(Hz)   ' + Object.keys(c).map(k => `${k}(mean/p50)`.padEnd(18)).join('') + (c.move && c.still ? 'move-still  ' : '') + (c.fire && c.still ? 'fire-still  ' : '') + 'side(still)');
  BANDS.forEach((f, b) => {
    console.log(String(Math.round(f)).padStart(6) + '     ' + Object.keys(c).map(k => `${c[k].meanDb[b].toFixed(1)}/${c[k].p50[b].toFixed(1)}`.padEnd(18)).join('')
      + (c.move && c.still ? (c.move.p50[b] - c.still.p50[b]).toFixed(1).padEnd(12) : '') + (c.fire && c.still ? (c.fire.p50[b] - c.still.p50[b]).toFixed(1).padEnd(12) : '') + (c.still ? c.still.sideShareDb[b] : ''));
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main();
