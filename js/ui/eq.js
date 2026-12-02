// イコライザー画面: USR EQ / SPK EQ の編集と本体への書き込み。
import { h, app, run, toast, graph, drawGraph, legend, COLORS, clone, download, pickFiles } from './core.js';
import { CMD, FILTER, FILTER_CODE, EQ_LIMITS, USR_CHANNEL_TITLES, SPK_CHANNEL_TITLES, PRESET_INDEX, flatPreset } from '../protocol.js';
import { logGrid, channelResponse, bandResponse, safePreGain } from '../dsp.js';
import { presetToText, textToPreset, fitChannels } from '../profiles.js';
import { $t } from '../i18n.js';

const FREQS = logGrid(20, 20000, 24);
const TYPE_LABEL = { 0: $t('オフ'), 5: $t('ピーク'), 3: $t('ローシェルフ'), 4: $t('ハイシェルフ'), 1: $t('ローパス'), 2: $t('ハイパス') };
const TYPE_ORDER = [0, 5, 3, 4, 1, 2];

// 編集中の作業コピー。本体へ書き込むまで T71 には反映されない。
// slot / slotName: カスタム枠の選択と入力中の名前。画面を描き直しても消えないようここに持つ(slotName が null のときは保存済みの名前を表示)
const ed = { group: 'usr', ch: 0, preset: null, enable: true, dirty: false, source: '', slot: 0, slotName: null };

export function channelTitles(group, nCh) {
  const t = group === 'usr' ? USR_CHANNEL_TITLES[nCh] : SPK_CHANNEL_TITLES[nCh];
  return t ?? Array.from({ length: nCh }, (_, i) => `ch${i + 1}`);
}

function loadFromDevice(force = false) {
  const e = app.device?.eq[ed.group];
  if (!e?.preset) { if (!ed.preset) { ed.preset = flatPreset(ed.group === 'usr' ? 1 : 2); ed.source = $t('未接続(仮の初期値)'); } return; }
  if (ed.dirty && !force && ed.preset) return;
  ed.preset = clone(e.preset);
  ed.enable = !!e.groupCfg?.enable;
  ed.dirty = false;
  ed.source = $t('T71 の現在値');
  ed.ch = Math.min(ed.ch, ed.preset.channels.length - 1);
}

// 他の画面から EQ を編集画面に送る(ヘッドホン補正の結果など)
export function openInEditor(group, preset, source) {
  ed.group = group;
  // 7.1ch 用の USR EQ は、本体が 2.0ch 処理の最中でも書き込める(書き込み時に一時的に固定する)ので、そのまま開く
  const keep = !app.device || (group === 'usr' && app.device.canWriteUsr(preset.channels.length));
  ed.preset = clone(keep ? preset : fitChannels(preset, app.device.expectedChannels(group)));
  ed.enable = true; ed.dirty = true; ed.ch = 0; ed.source = source;
}

export function onDeviceChange(detail) {
  if (detail.what === 'eq' && detail.group === ed.group && !ed.dirty) { ed.preset = null; loadFromDevice(true); return true; }
  return detail.what === 'connected' || detail.what === 'names' || detail.what === 'config';
}
export function onDisconnect() { ed.preset = null; ed.dirty = false; ed.slotName = null; }

export function render(root) {
  loadFromDevice();
  const dev = app.device;
  const p = ed.preset, ch = p.channels[ed.ch];
  const titles = channelTitles(ed.group, p.channels.length);
  const mark = () => { ed.dirty = true; status.textContent = statusText(); canvas.repaint(); };
  const statusText = () => (ed.dirty ? $t('未書き込みの変更があります') : $t('表示中: {0}', [ed.source]));
  const status = h('span', { class: 'muted' }, statusText());

  const canvas = graph(c => {
    const series = ch.bands.filter(x => x.type !== FILTER.Bypass).map(x => ({ freqs: FREQS, db: bandResponse(x, FREQS), color: COLORS.faint, width: 1 }));
    series.push({ freqs: FREQS, db: channelResponse(ch, FREQS, { includePreGain: false }), color: COLORS.main, width: 2.5, fill: COLORS.fill });
    series.push({ freqs: FREQS, db: channelResponse(ch, FREQS), color: COLORS.alt, width: 1.5, dash: [5, 4] });
    drawGraph(c, series, { yMin: -18, yMax: 18, yStep: 6 });
  });

  const rows = ch.bands.map((band, i) => {
    const tr = h('tr', { class: band.type === FILTER.Bypass ? 'off' : '' });
    const gainNum = h('input', { type: 'number', step: 0.1, min: -24, max: 24, value: band.gain, 'aria-label': $t('バンド{0} ゲイン', [i + 1]) });
    const gainRange = h('input', { type: 'range', step: 0.1, min: -12, max: 12, value: band.gain, 'aria-label': $t('バンド{0} ゲイン スライダー', [i + 1]) });
    const setGain = v => { band.gain = Math.min(24, Math.max(-24, Number(v) || 0)); gainNum.value = band.gain; gainRange.value = band.gain; mark(); };
    gainNum.onchange = () => setGain(gainNum.value);
    gainRange.oninput = () => setGain(gainRange.value);
    tr.append(
      h('td', { class: 'n' }, i + 1),
      h('td', null, h('select', { 'aria-label': $t('バンド{0} 種類', [i + 1]), onchange: e => { band.type = Number(e.target.value); tr.className = band.type === FILTER.Bypass ? 'off' : ''; mark(); } },
        TYPE_ORDER.map(t => h('option', { value: t, selected: band.type === t }, TYPE_LABEL[t])))),
      h('td', null, h('input', { type: 'number', min: EQ_LIMITS.freq.min, max: EQ_LIMITS.freq.max, step: 1, value: band.freq, 'aria-label': $t('バンド{0} 周波数', [i + 1]),
        onchange: e => { band.freq = Math.round(Math.min(EQ_LIMITS.freq.max, Math.max(EQ_LIMITS.freq.min, Number(e.target.value) || 1000))); e.target.value = band.freq; mark(); } })),
      h('td', null, gainNum), h('td', { style: 'width:34%' }, gainRange),
      h('td', null, h('input', { type: 'number', min: 0.1, max: 15, step: 0.01, value: Math.round(band.q * 1000) / 1000, 'aria-label': $t('バンド{0} Q', [i + 1]),
        onchange: e => { band.q = Math.min(15, Math.max(0.1, Number(e.target.value) || 1.414)); e.target.value = band.q; mark(); } })),
    );
    return tr;
  });

  const preInput = h('input', { type: 'number', step: 0.1, min: -24, max: 24, value: ch.preGain, 'aria-label': $t('プリアンプ'),
    onchange: e => { ch.preGain = Math.min(24, Math.max(-24, Number(e.target.value) || 0)); e.target.value = ch.preGain; mark(); } });

  const nSlots = dev ? dev.customSlotCount(ed.group) : (ed.group === 'usr' ? 10 : 20);
  const names = dev?.eq[ed.group].names ?? {};
  const slotSel = h('select', { 'aria-label': $t('カスタム枠') }, Array.from({ length: nSlots }, (_, i) => h('option', { value: i }, names[i] ? $t('カスタム {0}: {1}', [i + 1, names[i]]) : $t('カスタム {0}(空き)', [i + 1]))));
  const slotName = h('input', { type: 'text', placeholder: $t('保存する名前'), maxlength: 30, style: 'width:180px' });
  ed.slot = Math.min(ed.slot, nSlots - 1);
  slotSel.value = String(ed.slot);
  slotName.value = ed.slotName ?? names[ed.slot] ?? '';
  slotName.oninput = () => { ed.slotName = slotName.value; };
  slotSel.onchange = () => { ed.slot = Number(slotSel.value); ed.slotName = null; slotName.value = names[ed.slot] ?? ''; };

  const write = async () => {
    await dev.applyEq(ed.group, p, { enable: ed.enable });
    ed.dirty = false; ed.source = $t('T71 の現在値');
    app.refresh();
  };

  root.append(h('div', { class: 'stack' },
    h('div', { class: 'card stack' },
      h('div', { class: 'row between' },
        h('div', { class: 'row' },
          h('div', { class: 'seg' }, [['usr', $t('USR EQ(音作り)')], ['spk', $t('SPK EQ(機器補正)')]].map(([g, label]) =>
            h('button', { class: ed.group === g ? 'on' : '', onclick: () => {
              if (ed.dirty && !confirm($t('書き込んでいない変更があります。破棄して切り替えますか?'))) return;
              ed.group = g; ed.preset = null; ed.dirty = false; ed.ch = 0; ed.slot = 0; ed.slotName = null; app.refresh();
            } }, label))),
          h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: ed.enable, onchange: e => { ed.enable = e.target.checked; mark(); } }), $t('この EQ を有効にする')),
        ),
        status,
      ),
      p.channels.length > 1 && h('div', { class: 'row' },
        h('div', { class: 'seg' }, titles.map((t, i) => h('button', { class: ed.ch === i ? 'on' : '', onclick: () => { ed.ch = i; app.refresh(); } }, t))),
        h('button', { class: 'small ghost', title: $t('表示中のチャンネルの設定を他の全チャンネルへ複製します'), onclick: () => {
          p.channels = p.channels.map(() => clone(ch)); ed.dirty = true; app.refresh(); toast($t('全チャンネルに複製しました(未書き込み)'));
        } }, $t('このチャンネルを全チャンネルへ複製')),
      ),
      dev && ed.group === 'usr' && dev.usbModeIndex === 1 && dev.expectedChannels('usr') === 1 && p.channels.length === 1 && h('p', { class: 'note warn' },
        $t('USB モードは 7.1ch ですが、7.1ch 処理への固定がオフのため、いまは 2.0ch の音声として処理されています。ここには 2.0ch 用の USR EQ が表示されています。'), ' ',
        h('button', { class: 'small', onclick: e => run(e.target, async () => {
          await dev.setByte(CMD.SetUsbChLock, 1);
          await new Promise(r => setTimeout(r, 800));
          await dev.refreshEq(); ed.preset = null; ed.dirty = false; app.refresh();
        }, $t('7.1ch 処理に固定しました')) }, $t('7.1ch 処理に固定する'))),
      canvas,
      legend([[COLORS.main, $t('EQ の合成特性')], [COLORS.alt, $t('プリアンプ込み(0 dB を超えると音割れの恐れ)')], [COLORS.faint, $t('各バンド')]]),
      h('div', { class: 'row' },
        h('label', null, $t('プリアンプ '), preInput, ' dB'),
        h('button', { class: 'small', title: $t('いちばん持ち上がっている所が 0 dB を超えない値にします'), onclick: () => { ch.preGain = safePreGain(ch); preInput.value = ch.preGain; mark(); } }, $t('音割れしない値に自動設定')),
        ed.group === 'usr' && h('span', { class: 'row' },
          h('label', null, $t('クロスフィード 前 '), h('input', { type: 'number', min: 0, max: 50, step: 1, value: p.xfeedFront, onchange: e => { p.xfeedFront = Math.min(50, Math.max(0, Math.round(Number(e.target.value) || 0))); e.target.value = p.xfeedFront; mark(); } })),
          p.channels.length > 1 && h('label', null, $t('後 '), h('input', { type: 'number', min: 0, max: 50, step: 1, value: p.xfeedBack, onchange: e => { p.xfeedBack = Math.min(50, Math.max(0, Math.round(Number(e.target.value) || 0))); e.target.value = p.xfeedBack; mark(); } })),
          h('small', null, $t('0 = オフ(FPS ではオフ推奨)')),
        ),
      ),
      h('table', { class: 'bands' },
        h('thead', null, h('tr', null, ['#', $t('種類'), $t('周波数 (Hz)'), $t('ゲイン (dB)'), '', 'Q'].map(t => h('th', null, t)))),
        h('tbody', null, rows)),
      h('div', { class: 'row' },
        h('button', { class: 'primary', disabled: !dev, onclick: e => run(e.target, write, $t('{0} EQ を T71 に書き込み、読み戻して一致を確認しました', [ed.group === 'usr' ? 'USR' : 'SPK'])) }, $t('T71 に書き込む')),
        h('button', { disabled: !dev, onclick: e => run(e.target, async () => { await dev.refreshEq(); ed.preset = null; ed.dirty = false; app.refresh(); }, $t('T71 から読み直しました')) }, $t('T71 から読み直す')),
        h('button', { onclick: () => {
          const flat = flatPreset(p.channels.length);
          p.channels = flat.channels; p.xfeedFront = 0; p.xfeedBack = 0; ed.dirty = true; app.refresh();
        } }, $t('フラットに戻す')),
        h('button', { class: 'ghost', onclick: async () => {
          const [f] = await pickFiles({ accept: '.txt' });
          if (!f) return;
          try {
            const preset = textToPreset(f.text);
            ed.preset = fitChannels(preset, p.channels.length); ed.dirty = true; ed.source = f.name; ed.ch = 0; app.refresh();
            toast($t('{0} を読み込みました(未書き込み)', [f.name]), 'ok');
          } catch (err) { toast(err.message, 'error'); }
        } }, $t('テキスト EQ を読み込む')),
        h('button', { class: 'ghost', onclick: () => download(`T71_${ed.group.toUpperCase()}_EQ.txt`, presetToText(p, { title: `T71 Studio ${ed.group.toUpperCase()} EQ` }), 'text/plain') }, $t('テキスト EQ で書き出す')),
      ),
      !dev && h('p', { class: 'muted' }, $t('T71 に接続すると、現在の設定の読み込みと書き込みができます。')),
    ),
    h('div', { class: 'card stack' },
      h('h3', null, $t('T71 本体のプリセット枠')),
      h('p', { class: 'muted' }, $t('T71 本体に保存しておくと、PC がなくても本体のボタンで呼び出せます。保存されるのは「T71 に書き込み済み」の {0} EQ です。', [ed.group === 'usr' ? 'USR' : 'SPK'])),
      h('div', { class: 'row' }, slotSel, slotName,
        h('button', { disabled: !dev, onclick: e => run(e.target, async () => {
          if (ed.dirty) throw new Error($t('先に「T71 に書き込む」で現在の編集内容を書き込んでください'));
          const name = slotName.value.trim();
          if (!name) throw new Error($t('保存する名前を入力してください'));
          const i = Number(slotSel.value);
          if (names[i] && names[i] !== name && !confirm($t('カスタム {0}「{1}」を上書きしますか?', [i + 1, names[i]]))) return null;
          await dev.savePreset(ed.group, i, name); ed.slotName = null; app.refresh();
          return true;
        }, r => (r ? $t('カスタム枠に保存しました') : $t('保存を取りやめました'))) }, $t('この枠に保存')),
        h('button', { disabled: !dev, onclick: e => run(e.target, async () => {
          if (ed.dirty && !confirm($t('書き込んでいない変更は失われます。呼び出しますか?'))) return;
          await dev.loadPreset(ed.group, PRESET_INDEX.Custom1 + Number(slotSel.value));
          ed.preset = null; ed.dirty = false; app.refresh();
        }, $t('枠から呼び出しました')) }, $t('この枠を呼び出す')),
      ),
    ),
  ));
}

export { FILTER_CODE };
