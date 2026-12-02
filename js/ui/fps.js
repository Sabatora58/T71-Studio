// FPS プロファイル画面: タイトル別の音作り(USR EQ)と、ヘッドホン補正(SPK EQ)の組み合わせ。
import { h, app, run, toast, graph, drawGraph, legend, COLORS, download } from './core.js';
import { TITLES, titleById, buildTitlePreset } from '../fps-profiles.js';
import { logGrid, channelResponse } from '../dsp.js';
import { makeProfile, applyProfile } from '../profiles.js';
import { openInEditor } from './eq.js';
import { $t, joinList } from '../i18n.js';

const FREQS = logGrid(20, 20000, 24);
const st = { title: 'apex', mode: null, intensity: 100, spatial: 100, withCorrection: true };
const buildPreset = mode => buildTitlePreset(st.title, mode, st.intensity / 100, st.spatial / 100);
const MODE_LABEL = { stereo: '2.0ch', surround: '7.1ch' };

// 表示と既定の選択は USB モードを基準にする(本体内部の処理は、固定がオフだと流れている音声で 2.0ch / 7.1ch が切り替わる)
const deviceMode = () => (app.device ? (app.device.usbModeIndex === 1 ? 'surround' : 'stereo') : null);
const processingMode = () => (app.device ? (app.device.expectedChannels('usr') === 5 ? 'surround' : 'stereo') : null);

function buildProfile() {
  const title = titleById(st.title);
  const mode = st.mode ?? deviceMode() ?? 'stereo';
  const useCorr = st.withCorrection && app.correction;
  return makeProfile({
    name: `${title.name} ${MODE_LABEL[mode]}${useCorr ? ` × ${app.correction.label}` : ''}`,
    note: title.summary,
    usr: { enable: true, headroom: 0, preset: buildPreset(mode) },
    spk: useCorr ? { enable: true, headroom: 0, preset: app.correction.preset } : null,
    meta: { game: st.title, intensity: st.intensity, spatial: mode === 'surround' ? st.spatial : null, headphone: useCorr ? { label: app.correction.label, source: app.correction.source, target: app.correction.target } : null },
  });
}

export function render(root) {
  const dev = app.device;
  const dm = deviceMode();
  if (dm && st.mode === null) st.mode = dm;
  const mode = st.mode ?? 'stereo';
  const title = titleById(st.title);
  const preset = buildPreset(mode);
  const pm = processingMode();
  const mismatch = dev && !dev.canWriteUsr(mode === 'surround' ? 5 : 1);

  const canvas = graph(c => {
    const ch = preset.channels;
    const series = mode === 'stereo'
      ? [{ freqs: FREQS, db: channelResponse(ch[0], FREQS), color: COLORS.main, width: 2.5, fill: COLORS.fill }]
      : [
        { freqs: FREQS, db: channelResponse(ch[2], FREQS), color: COLORS.dim, width: 1.5, dash: [4, 4] },
        { freqs: FREQS, db: channelResponse(ch[1], FREQS), color: COLORS.ok, width: 1.5 },
        { freqs: FREQS, db: channelResponse(ch[4], FREQS), color: COLORS.pink, width: 1.5 },
        { freqs: FREQS, db: channelResponse(ch[3], FREQS), color: COLORS.alt, width: 2.5 },
        { freqs: FREQS, db: channelResponse(ch[0], FREQS), color: COLORS.main, width: 2.5 },
      ];
    drawGraph(c, series, { yMin: -18, yMax: 6, yStep: 3 });
  }, 230);

  const intensityOut = h('output', null, `${st.intensity}%`);
  const spatialOut = h('output', null, `${st.spatial}%`);
  root.append(h('div', { class: 'stack' },
    h('div', { class: 'card stack' },
      h('div', { class: 'row between' },
        h('h2', null, $t('タイトルを選ぶ')),
        h('div', { class: 'row' },
          h('span', { class: 'muted' }, $t('作るプロファイル:')),
          h('div', { class: 'seg' }, ['stereo', 'surround'].map(m => h('button', { class: mode === m ? 'on' : '', onclick: () => { st.mode = m; app.refresh(); } }, MODE_LABEL[m]))),
          dm && h('span', { class: 'badge b' }, $t('T71 は現在 {0} モード', [MODE_LABEL[dm]])),
          dm && pm !== dm && h('span', { class: 'badge' }, $t('現在の処理: {0}', [MODE_LABEL[pm]])),
        )),
      h('div', { class: 'titles' }, TITLES.map(t => h('button', { class: st.title === t.id ? 'on' : '', onclick: () => { st.title = t.id; app.refresh(); } },
        t.name, h('span', { class: 'rec' }, $t('おすすめ: {0}', [t.recommend]))))),
    ),
    h('div', { class: 'grid cols2' },
      h('div', { class: 'card stack' },
        h('h2', null, $t('{0} ・ {1}', [title.name, MODE_LABEL[mode]])),
        h('p', null, title.summary),
        h('p', { class: 'note' }, title.tip),
        canvas,
        mode === 'stereo' ? legend([[COLORS.main, $t('全体にかかる音作り(プリアンプ込み)')]])
          : legend([[COLORS.main, $t('フロント')], [COLORS.alt, $t('バック')], [COLORS.pink, $t('サイド')], [COLORS.ok, $t('センター')], [COLORS.dim, $t('LFE(低音専用)')]]),
        h('label', null, $t('効きの強さ '), h('input', { type: 'range', min: 0, max: 200, step: 10, value: st.intensity, style: 'width:220px; vertical-align:middle',
          oninput: e => { intensityOut.textContent = `${e.target.value}%`; }, onchange: e => { st.intensity = Number(e.target.value); app.refresh(); } }), ' ', intensityOut),
        mode === 'surround' && h('label', null, $t('空間強調(前後の聞き分け) '), h('input', { type: 'range', min: 0, max: 200, step: 10, value: st.spatial, style: 'width:220px; vertical-align:middle',
          oninput: e => { spatialOut.textContent = `${e.target.value}%`; }, onchange: e => { st.spatial = Number(e.target.value); app.refresh(); } }), ' ', spatialOut),
        mode === 'surround'
          ? h('small', null, $t('T71 は通常のヘッドホンでは 7.1ch を HRTF ではなくダウンミックスで 2ch にします。前後を聞き分けやすくするため、前と後ろのチャンネルに「方向決定帯域」の補正(後ろ: 1 kHz 付近と 12 kHz 付近を強調、前: 400 Hz 付近と 4 kHz 付近を強調)を加えています。効き方には個人差があるので、違和感があれば空間強調を下げてください。'))
          : h('small', null, $t('2.0ch では T71 の USR EQ は左右共通の 1 系統です。ゲーム側の立体音響があるタイトルでは、高さや前後の手がかりがある 5〜12 kHz を大きく変えないようにしています。')),
        h('small', null, $t('補正量は複数の出典で一致する部分だけを採用しているため控えめです。物足りなければ効きの強さを上げるか、イコライザーで調整してください。')),
      ),
      h('div', { class: 'card stack' },
        h('h2', null, $t('使用機器との組み合わせ')),
        app.correction
          ? h('div', { class: 'stack' },
            h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: st.withCorrection, onchange: e => { st.withCorrection = e.target.checked; app.refresh(); } }),
              h('span', null, $t('{0} の補正を SPK EQ に入れる', [app.correction.label]))),
            h('small', null, $t('測定: {0} / ターゲット: {1}', [app.correction.source, app.correction.target])),
            h('p', { class: 'muted' }, $t('機器のクセを補正してからタイトル別の音作りを重ねるので、どの機器でも狙った聞こえ方に近づきます。')))
          : h('p', { class: 'note' }, $t('まだ機器の補正がありません。「ヘッドホン補正」で使用機器を選ぶと、機器 × タイトルの組み合わせプロファイルを作れます(補正なしでも書き込めます)。'),
            ' ', h('button', { class: 'small', onclick: () => { app.tab = 'headphone'; app.refresh(); } }, $t('ヘッドホン補正へ'))),
        h('dl', { class: 'kv' },
          h('dt', null, 'USR EQ'), h('dd', null, $t('{0} の音作り({1} 用 {2} チャンネル)', [title.name, MODE_LABEL[mode], preset.channels.length])),
          h('dt', null, 'SPK EQ'), h('dd', null, st.withCorrection && app.correction ? $t('{0} の補正', [app.correction.label]) : $t('変更しません(現在の設定のまま)')),
          h('dt', null, $t('7.1ch 個別音量')), h('dd', null, $t('変更しません')),
        ),
        mismatch && h('p', { class: 'note warn' }, $t('T71 は {0} モードです。{1} 用は書き込めません。上の切り替えを {2} にするか、「本体設定」で USB モードを変更してください。', [MODE_LABEL[dm], MODE_LABEL[mode], MODE_LABEL[dm]])),
        h('div', { class: 'row' },
          h('button', { class: 'primary', disabled: !dev || mismatch, onclick: e => run(e.target, async () => {
            const done = await applyProfile(dev, buildProfile(), { usr: true, spk: true, volumes: false });
            app.refresh();
            return done;
          }, done => $t('{0} を T71 に書き込み、読み戻して一致を確認しました', [joinList(done)])) }, $t('T71 に書き込む')),
          h('button', { onclick: () => { const p = buildProfile(); app.library.add(p); toast($t('「{0}」をマイプロファイルに保存しました', [p.name]), 'ok'); } }, $t('マイプロファイルに保存')),
          h('button', { class: 'ghost', onclick: () => { const p = buildProfile(); download(`${p.name}.t71profile.json`, JSON.stringify(p, null, 2)); } }, $t('ファイルに書き出す')),
          h('button', { class: 'ghost', onclick: () => { openInEditor('usr', preset, `${title.name} ${MODE_LABEL[mode]}`); app.tab = 'eq'; app.refresh(); } }, $t('イコライザーで微調整')),
        ),
        !dev && h('p', { class: 'muted' }, $t('T71 に接続すると書き込めます。')),
      ),
    ),
  ));
}
