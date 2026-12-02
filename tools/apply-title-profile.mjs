// タイトル別プロファイルを実機の USR EQ に書き込む(SPK EQ と 7.1ch 個別音量には触れない)。
// 書き込む前の状態を、画面の「プロファイル管理」から読み込める形式で backups/ に保存する。
//
// 使い方: node tools/apply-title-profile.mjs <タイトルID> <stereo|surround> [強さ% 既定100] [空間強調% 既定100]
//         node tools/apply-title-profile.mjs --restore-usr <backups 内のファイル>     … USR EQ をバックアップの状態へ戻す
//   ※ server.py を起動しておくこと
//
// T71 の USR EQ は「いま本体が行っている処理」(2.0ch か 7.1ch か)の分しか読み書きできない。USB モードが 7.1ch でも、
// 「7.1ch 処理に固定」がオフで 7.1ch の音声が流れていなければ 2.0ch 処理になる。surround を指定したのに 2.0ch 処理の
// ときは、固定を一時的にオンにして書き込み、終わったら元に戻す。
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { T71Device } from '../js/device.js';
import { BridgeTransport } from '../js/transport.js';
import { CMD, FILTER_CODE, PRESET_INDEX, hex, encodeEqPreset } from '../js/protocol.js';
import { buildTitlePreset, titleById } from '../js/fps-profiles.js';
import { captureProfile, normalizeProfile } from '../js/profiles.js';
import { channelResponse, logGrid } from '../js/dsp.js';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const args = process.argv.slice(2);
const dev = new T71Device(new BridgeTransport(process.env.T71_URL ?? 'http://127.0.0.1:7171'));
dev.addEventListener('error', e => console.log('  device error:', e.detail.message));
let failed = 0;
const check = (name, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  ' + extra : ''}`); if (!ok) failed++; };
const modeNow = () => (dev.expectedChannels('usr') === 5 ? 'surround' : 'stereo');
const label = m => (m === 'surround' ? '7.1ch' : '2.0ch');

async function reload() {
  if (!dev.connected) { await dev.transport.close().catch(() => {}); await sleep(1500); await dev.connect(); }
  await dev.refreshConfig(); await dev.refreshEq(); await dev.refreshStatus();
}
// 「7.1ch 処理に固定」を切り替え、処理モードが変わるのを待つ
async function setLock(on) {
  await dev.setByte(CMD.SetUsbChLock, on ? 1 : 0).catch(() => {});
  for (let i = 0; i < 8; i++) {
    await sleep(600);
    try { await reload(); } catch { continue; }
    if ((dev.config.usb.chLock === 1) === on && (!on || modeNow() === 'surround')) return true;
  }
  return false;
}
function show() {
  const names = modeNow() === 'surround' ? ['フロント', 'センター', 'LFE', 'バック', 'サイド'] : ['全体'];
  const grid = logGrid();
  dev.eq.usr.preset.channels.forEach((c, i) => {
    const active = c.bands.filter(b => b.type !== 0 && b.gain !== 0);
    console.log(`  ${names[i].padEnd(5)} pre ${String(c.preGain).padStart(5)} dB  最大 ${Math.max(...channelResponse(c, grid)).toFixed(1)} dB  `
      + (active.map(b => `${FILTER_CODE[b.type]} ${b.freq}Hz ${b.gain > 0 ? '+' : ''}${b.gain}`).join(' | ') || '(フラット)'));
  });
}

await dev.connect();
await dev.refreshStatus();
console.log(`T71 v${dev.firmware} / USB モード ${dev.usbModeIndex === 1 ? '7.1ch' : '2.0ch 系'} / 現在の処理 ${label(modeNow())} / 7.1ch 固定 ${dev.config.usb.chLock ? 'オン' : 'オフ'} / USR EQ enable=${dev.eq.usr.groupCfg.enable} idx=${dev.eq.usr.groupCfg.presetIdx}`);

if (args[0] === '--restore-usr') {
  const p = normalizeProfile(JSON.parse(readFileSync(args[1], 'utf8')));
  if (!p.usr) { console.error('このバックアップには USR EQ がありません'); process.exit(1); }
  if (p.usr.preset.nCh !== dev.expectedChannels('usr')) { console.error(`バックアップは ${p.usr.preset.nCh} 系統用ですが、本体は現在 ${dev.expectedChannels('usr')} 系統の処理です`); process.exit(1); }
  await dev.applyEq('usr', p.usr.preset, { enable: p.usr.enable, headroom: p.usr.headroom });
  // 中身がフラットなら内蔵の Flat(0 番)を呼び出して、プリセット番号も元の表示に戻す
  const flat = p.usr.preset.channels.every(c => c.preGain === 0 && c.bands.every(b => b.gain === 0));
  if (flat) { await dev.loadPreset('usr', PRESET_INDEX.Flat); if (!p.usr.enable) await dev.setEqEnable('usr', false); }
  await reload();
  check('USR EQ をバックアップの状態へ戻した', dev.eq.usr.groupCfg.enable === (p.usr.enable ? 1 : 0)
    && dev.eq.usr.preset.channels.every((c, i) => c.preGain === p.usr.preset.channels[i].preGain && c.bands.every((b, k) => b.gain === p.usr.preset.channels[i].bands[k].gain)),
  `enable=${dev.eq.usr.groupCfg.enable} idx=${dev.eq.usr.groupCfg.presetIdx}`);
  show();
} else {
  const [id = 'apex', want = 'surround', intensity = '100', spatial = '100'] = args;
  if (!titleById(id) || !['stereo', 'surround'].includes(want)) { console.error('使い方: <タイトルID> <stereo|surround> [強さ%] [空間強調%]'); process.exit(1); }
  const lock0 = dev.config.usb.chLock;
  let lockedTemporarily = false;
  try {
    if (modeNow() !== want) {
      if (want === 'surround' && dev.usbModeIndex === 1 && !lock0) {
        console.log('  7.1ch 処理に一時的に固定します');
        lockedTemporarily = true;
        check('7.1ch 処理へ切り替わった', await setLock(true));
      }
      if (modeNow() !== want) throw new Error(`本体は ${label(modeNow())} 処理のため ${label(want)} 用を書き込めません(USB モードを確認してください)`);
    }
    const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19);
    mkdirSync(new URL('../backups/', import.meta.url), { recursive: true });
    const backupName = `before-${id}-${want}-${stamp}.t71profile.json`;
    writeFileSync(new URL(`../backups/${backupName}`, import.meta.url), JSON.stringify(captureProfile(dev, `書き込み前の設定(${label(want)}) ${stamp}`), null, 2));
    console.log('  バックアップ: backups/' + backupName);

    const preset = buildTitlePreset(id, want, Number(intensity) / 100, Number(spatial) / 100);
    const spkBefore = hex(dev.eq.spk.presetBytes), volBefore = JSON.stringify(dev.status.vol.snk_ch_dB60);
    await dev.applyEq('usr', preset, { enable: true });       // 読み戻して不一致なら例外
    await reload();
    check(`${titleById(id).name} ${label(want)} 用: 読み戻した USR EQ が書き込んだ内容と一致`, hex(dev.eq.usr.presetBytes) === hex(encodeEqPreset(preset)));
    check('USR EQ が有効', dev.eq.usr.groupCfg.enable === 1);
    check('SPK EQ は変更なし', hex(dev.eq.spk.presetBytes) === spkBefore);
    check('7.1ch 個別音量は変更なし', JSON.stringify(dev.status.vol.snk_ch_dB60) === volBefore);
    show();
  } catch (e) { check('書き込み', false, e.message); }
  finally {
    if (lockedTemporarily) {
      const ok = await setLock(false);
      check('「7.1ch 処理に固定」を元のオフへ戻した', ok && dev.config.usb.chLock === 0);
    }
  }
}
await dev.disconnect().catch(() => {});
process.exit(failed ? 1 : 0);
