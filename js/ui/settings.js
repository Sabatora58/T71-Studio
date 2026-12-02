// ホーム(状態表示)と本体設定の画面。
import { h, app, run, toast } from './core.js';
import { CMD, CHANNEL_NAMES_8 } from '../protocol.js';
import { $t } from '../i18n.js';

const USB_MODES = [
  [$t('2.0ch(ハイレゾ)'), $t('2ch・最大 384 kHz。ゲーム側の立体音響(HRTF)を使うタイトル向け')],
  [$t('7.1ch(サラウンド)'), $t('7.1ch・96 kHz。T71 が 7.1ch をヘッドホン用に仮想化します')],
  ['PS5', $t('2ch・48 kHz(UAC1.0)')],
  ['Nintendo Switch', $t('2ch・48 kHz(UAC1.0)')],
];
const OUT_PORT = [$t('T71 専用 IEM'), '3.5mm', $t('2.5mm バランス'), $t('4.4mm バランス'), 'QX-OVER'];
// デジタルフィルター名は公式ツールと同じ英語表記に統一する(どの言語でも訳さない)
const DAC_FILTERS = ['Linear phase fast roll-off', 'Linear phase slow roll-off', 'Linear phase super slow roll-off', 'Minimum phase fast roll-off', 'Minimum phase slow roll-off', 'Minimum phase super slow roll-off', 'Hybrid fast roll-off'];
const CH_LABEL = { FL: $t('前 左'), FR: $t('前 右'), C: $t('センター'), LFE: $t('LFE(低音)'), BL: $t('後 左'), BR: $t('後 右'), SL: $t('横 左'), SR: $t('横 右') };

function modeName(dev) { return USB_MODES[dev.usbModeIndex]?.[0] ?? $t('不明'); }

export function renderHome(root, actions) {
  const dev = app.device;
  if (!dev) {
    root.append(h('div', { class: 'grid cols2' },
      h('div', { class: 'card stack' },
        h('h2', null, $t('はじめに')),
        h('ol', { class: 'steps' },
          h('li', null, $t('T71 を USB で PC につなぎます')),
          h('li', null, $t('公式ツール(Qudelix 拡張機能)のタブが開いていたら閉じます(同時に操作すると設定が食い違います)')),
          h('li', null, $t('右上の「T71 に接続」を押します'))),
        h('p', { class: 'muted' }, $t('実機がなくても「デモモード」で全画面を試せます(T71 には何も書き込みません)。')),
        actions.webHid && h('p', null, h('button', { class: 'small ghost', onclick: actions.webHid }, $t('ブラウザから直接つなぐ(WebHID)')),
          ' ', h('small', null, $t('ローカルサーバー経由でつながらないときの予備の方法です(Chrome / Edge)'))),
      ),
      h('div', { class: 'card stack' },
        h('h2', null, $t('できること')),
        h('dl', { class: 'kv' },
          h('dt', null, $t('イコライザー')), h('dd', null, $t('USR EQ / SPK EQ(各 10 バンド)の編集と本体プリセット枠への保存')),
          h('dt', null, $t('ヘッドホン補正')), h('dd', null, $t('squig.link の測定データから、使用機器専用の補正を自動作成')),
          h('dt', null, $t('FPS プロファイル')), h('dd', null, $t('主要タイトル別の音作り(2.0ch / 7.1ch)。機器補正との組み合わせも可能')),
          h('dt', null, $t('プロファイル管理')), h('dd', null, $t('設定の取り込み・ファイルへの書き出し・読み込み')),
          h('dt', null, $t('本体設定')), h('dd', null, $t('USB モード切り替え、7.1ch の個別音量、DAC 設定')),
        ),
      ),
    ));
    return;
  }
  const s = dev.status, c = dev.config;
  const aud = s.aud ?? {}, vol = s.vol ?? {}, batt = s.batt ?? {};
  const playing = aud.state === 1;
  const eqLine = key => {
    const e = dev.eq[key];
    if (!e?.preset) return '—';
    const active = e.preset.channels.reduce((n, ch) => n + ch.bands.filter(b => b.type !== 0 && b.gain !== 0).length, 0);
    return $t('{0} ・ {1} チャンネル ・ 効いているバンド {2} 個', [e.groupCfg?.enable ? $t('有効') : $t('無効'), e.preset.channels.length, active]);
  };
  root.append(h('div', { class: 'grid cols2' },
    h('div', { class: 'card stack' },
      h('h2', null, app.demo ? $t('デモ用の仮想 T71') : 'Qudelix-T71'),
      h('dl', { class: 'kv' },
        h('dt', null, $t('ファームウェア')), h('dd', null, `v${dev.firmware}`),
        h('dt', null, $t('USB モード')), h('dd', null, modeName(dev)),
        dev.usbModeIndex === 1 && h('dt', null, $t('現在の処理')),
        dev.usbModeIndex === 1 && h('dd', null, dev.expectedChannels('usr') === 5 ? '7.1ch' : $t('2.0ch(7.1ch の音声が流れると 7.1ch に切り替わります)')),
        h('dt', null, $t('再生状態')), h('dd', null, playing ? $t('再生中 ・ {0} kHz ・ {1} チャンネル入力', [(aud.fs / 1000).toFixed(1).replace('.0', ''), aud.nCh]) : $t('停止中')),
        h('dt', null, $t('出力端子')), h('dd', null, aud.outMode === 6 ? $t('未接続') : (OUT_PORT[aud.outMode] ?? '—')),
        h('dt', null, $t('本体音量')), h('dd', null, vol.snk_master_dB60 !== undefined ? `${(vol.snk_master_dB60 / 60).toFixed(1)} dB` : '—'),
        h('dt', null, $t('バッテリー')), h('dd', null, batt.level !== undefined ? `${batt.level}% (${(batt.voltage / 1000).toFixed(2)} V)` : '—'),
      ),
      app.demo && h('p', { class: 'note warn' }, $t('デモモードです。ここでの操作は実機には反映されません。')),
    ),
    h('div', { class: 'card stack' },
      h('h2', null, $t('イコライザーの状態')),
      h('dl', { class: 'kv' },
        h('dt', null, $t('USR EQ(音作り)')), h('dd', null, eqLine('usr')),
        h('dt', null, $t('SPK EQ(機器補正)')), h('dd', null, eqLine('spk')),
      ),
      h('div', { class: 'row' },
        h('button', { onclick: () => actions.go('fps') }, $t('FPS プロファイルを選ぶ')),
        h('button', { onclick: () => actions.go('headphone') }, $t('ヘッドホン補正を作る')),
        h('button', { class: 'ghost', onclick: () => actions.go('library') }, $t('今の設定をバックアップ')),
      ),
      h('p', { class: 'muted' }, $t('設定を大きく変える前に「プロファイル管理」で今の状態を取り込んでおくと、いつでも戻せます。')),
    ),
  ));
}

export function renderSettings(root, actions) {
  const dev = app.device;
  if (!dev) { root.append(h('div', { class: 'card empty' }, $t('T71 に接続すると本体設定を変更できます'))); return; }
  const c = dev.config, vol = dev.status.vol;
  const mode = dev.usbModeIndex;
  const active = i => (mode === 1 ? true : i < 2);                 // 2ch 系のモードでは前 左右だけが使われる

  const volBox = h('div', { class: 'vols' }, CHANNEL_NAMES_8.map((name, i) => {
    const cur = vol ? vol.snk_ch_dB60[i] / 60 : 0;
    const out = h('output', null, `${cur.toFixed(1)} dB`);
    return h('label', null, CH_LABEL[name], out,
      h('input', { type: 'range', min: -20, max: 0, step: 0.5, value: Math.max(-20, cur), disabled: !active(i), 'aria-label': $t('{0} の音量', [CH_LABEL[name]]),
        oninput: e => { out.textContent = `${Number(e.target.value).toFixed(1)} dB`; },
        onchange: e => run(null, async () => { await dev.setChannelVolume(i + 1, Number(e.target.value)); await dev.refreshStatus(32); }) }));
  }));

  root.append(h('div', { class: 'stack' },
    h('div', { class: 'card stack' },
      h('h2', null, $t('USB モード')),
      h('div', { class: 'grid cols3' }, USB_MODES.map(([name, desc], i) =>
        h('button', { class: mode === i ? 'current' : '', 'aria-pressed': String(mode === i), style: 'text-align:left', onclick: e => {
          if (mode === i) return;
          if (!confirm($t('USB モードを「{0}」に切り替えます。\nT71 が USB を一度つなぎ直すため、数秒間音が止まります。よろしいですか?', [name]))) return;
          run(e.target, () => actions.switchUsbMode(i));
        } }, h('strong', null, name, mode === i && $t(' (使用中)')), h('div', { class: 'muted', style: 'font-size:12px' }, desc)))),
      h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: c.usb?.chLock === 1,
        onchange: e => run(e.target, () => dev.setByte(CMD.SetUsbChLock, e.target.checked ? 1 : 0), $t('変更しました')) }),
        $t('7.1ch モードのとき、2ch の音声でも 7.1ch 処理に固定する')),
      h('small', null, $t('USR EQ は 2.0ch 用(1 系統)と 7.1ch 用(5 系統)が別々に本体へ保存されます。モードを変えたら、そのモード用のプロファイルを書き込んでください。')),
    ),
    h('div', { class: 'card stack' },
      h('h2', null, $t('7.1ch の個別音量')),
      h('p', { class: 'muted' }, $t('チャンネルごとの音量バランスです(0 dB が最大)。後ろや横を相対的に目立たせたいときは、前やセンターを少し下げます。本体の音量(マスター)はここでは変更しません。')),
      volBox,
      mode !== 1 && h('small', null, $t('現在は 2ch 系のモードのため、前 左右以外は使われません。')),
    ),
    h('div', { class: 'card stack' },
      h('h2', null, 'DAC'),
      h('div', { class: 'row' },
        h('label', null, $t('デジタルフィルター '), h('select', { onchange: e => run(e.target, () => dev.setByte(CMD.SetDacFilter, Number(e.target.value)), $t('変更しました')) },
          DAC_FILTERS.map((t, i) => h('option', { value: i, selected: c.dac?.filterType === i }, t)))),
        h('label', null, $t('動作プロファイル '), h('select', { onchange: e => run(e.target, () => dev.setByte(CMD.SetDacProfile, Number(e.target.value)), $t('変更しました')) },
          [$t('標準(省電力)'), $t('パフォーマンス')].map((t, i) => h('option', { value: i, selected: c.dac?.profile === i }, t)))),
        h('label', null, $t('出力ゲイン '), h('select', { onchange: e => {
          const v = Number(e.target.value);
          if (v === 1 && !confirm($t('ハイゲインにすると最大音量が大きくなります。\n先に本体の音量を下げてから切り替えてください。切り替えますか?'))) { e.target.value = String(c.dac?.outPwr ?? 0); return; }
          run(e.target, () => dev.setByte(CMD.SetDacOutPwr, v), $t('変更しました'));
        } }, [$t('ノーマル'), $t('ハイ')].map((t, i) => h('option', { value: i, selected: c.dac?.outPwr === i }, t)))),
        h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: c.dac?.chSwap === 1,
          onchange: e => run(e.target, () => dev.setByte(CMD.SetDacSwap, e.target.checked ? 1 : 0), $t('変更しました')) }), $t('左右を入れ替える')),
      ),
    ),
    h('details', { class: 'log card' }, h('summary', null, $t('通信ログ(不具合の調査用)')),
      h('pre', { id: 'logView' }, actions.logText()),
      h('button', { class: 'small ghost', onclick: () => { navigator.clipboard?.writeText(actions.logText()); toast($t('コピーしました')); } }, $t('コピー'))),
  ));
}
