// 実機での書き込み検証。終了時に必ず開始前の状態へ戻し、戻ったことを確認する。
// 音が変わらない範囲だけを使う: 無効になっている EQ への書き込み、同じ値の再書き込み。
// 使い方: node tools/verify-device.mjs   ※ server.py を起動しておくこと
import { T71Device } from '../js/device.js';
import { BridgeTransport } from '../js/transport.js';
import { hex, CMD, PRESET_INDEX, FILTER } from '../js/protocol.js';

const dev = new T71Device(new BridgeTransport(process.env.T71_URL ?? 'http://127.0.0.1:7171'));
dev.addEventListener('error', e => console.log('  device error:', e.detail.message));
let failed = 0;
const check = (name, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  ' + extra : ''}`); if (!ok) failed++; };
const snap = () => JSON.stringify({ usrCfg: dev.eq.usr.groupCfg, spkCfg: dev.eq.spk.groupCfg, usr: hex(dev.eq.usr.presetBytes), spk: hex(dev.eq.spk.presetBytes), vol: dev.status.vol, dac: dev.config.dac, usb: dev.config.usb });

await dev.connect();
await dev.refreshStatus();
const before = snap();
const spk0 = structuredClone(dev.eq.spk.preset), spkCfg0 = { ...dev.eq.spk.groupCfg };
const usr0 = structuredClone(dev.eq.usr.preset), usrCfg0 = { ...dev.eq.usr.groupCfg };
console.log(`firmware ${dev.firmware}, USB mode ${dev.usbModeIndex}, SPK enable=${spkCfg0.enable} presetIdx=${spkCfg0.presetIdx}, USR enable=${usrCfg0.enable} presetIdx=${usrCfg0.presetIdx} nCh=${usr0.nCh}`);

try {
  // 1. SPK EQ: 同じ内容の再書き込み
  await dev.applyEq('spk', spk0);
  check('SPK EQ: identical rewrite verified by read-back', hex(dev.eq.spk.presetBytes) === JSON.parse(before).spk);

  // 2. SPK EQ: 実際に値を変えて書き、読み戻す(SPK EQ が無効のときだけ。有効だと音が変わるため)
  if (!spkCfg0.enable) {
    const mod = structuredClone(spk0);
    mod.channels[0].bands[0] = { type: FILTER.Peak, freq: 1234, gain: 1.5, q: 2.5 };
    mod.channels[1].preGain = -7.3;
    await dev.applyEq('spk', mod);
    const got = dev.eq.spk.preset;
    check('SPK EQ: modified values round-trip through the device',
      got.channels[0].bands[0].freq === 1234 && got.channels[0].bands[0].gain === 1.5 && Math.abs(got.channels[0].bands[0].q - 2.5) < 0.001 && got.channels[1].preGain === -7.3,
      JSON.stringify(got.channels[0].bands[0]));
    check('SPK EQ: stays disabled while writing', dev.eq.spk.groupCfg.enable === 0);
    await dev.applyEq('spk', spk0);
  } else console.log('SKIP  SPK EQ modify test (SPK EQ is enabled; would be audible)');

  // 3. USR EQ: 同じ内容の再書き込み(3 分割で送る 5ch 構成の確認を兼ねる)
  await dev.applyEq('usr', usr0);
  check(`USR EQ (${usr0.nCh}ch): identical rewrite verified by read-back`, hex(dev.eq.usr.presetBytes) === JSON.parse(before).usr);
  check('USR EQ: preset index becomes "custom" (255) after a manual write', dev.eq.usr.groupCfg.presetIdx === PRESET_INDEX.UNKNOWN);
  // 元がフラット(0 番)なら、0 番を呼び出して番号も元に戻す
  if (usrCfg0.presetIdx === PRESET_INDEX.Flat) {
    await dev.loadPreset('usr', PRESET_INDEX.Flat);
    check('USR EQ: LoadEqPreset(Flat) restores index 0', dev.eq.usr.groupCfg.presetIdx === PRESET_INDEX.Flat);
  }

  // 4. 7.1ch 個別音量: 現在と同じ値を書く
  const vol0 = dev.status.vol.snk_ch_dB60.slice();
  await dev.applyChannelVolumes(vol0.map(v => v / 60));
  check('Channel volumes: rewriting the current values changes nothing', JSON.stringify(dev.status.vol.snk_ch_dB60) === JSON.stringify(vol0), vol0.map(v => v / 60).join(','));

  // 5. DAC フィルター: 現在と同じ値を書く
  const filter0 = dev.config.dac.filterType;
  await dev.setByte(CMD.SetDacFilter, filter0);
  check('DAC filter: rewriting the current value changes nothing', dev.config.dac.filterType === filter0);
} catch (e) {
  check('no exception during tests', false, e.message);
} finally {
  // 復元と最終確認
  try {
    await dev.refreshEq(); await dev.refreshConfig(); await dev.refreshStatus();
    if (hex(dev.eq.spk.presetBytes) !== JSON.parse(before).spk) await dev.applyEq('spk', spk0);
    if (hex(dev.eq.usr.presetBytes) !== JSON.parse(before).usr) await dev.applyEq('usr', usr0);
    await dev.refreshEq(); await dev.refreshConfig(); await dev.refreshStatus();
    const a = JSON.parse(before), b = JSON.parse(snap());
    // 音量の実効値(vrms)と入力側の値は再生状況で動くので比較から外す
    for (const o of [a, b]) for (const k of Object.keys(o.vol)) if (!k.startsWith('snk_')) delete o.vol[k];
    const diff = Object.keys(a).filter(k => JSON.stringify(a[k]) !== JSON.stringify(b[k]));
    check('device state after the run equals the state before', diff.length === 0, diff.length ? `differs: ${diff.join(', ')} ${diff.map(k => JSON.stringify(a[k]) + ' -> ' + JSON.stringify(b[k])).join(' ; ').slice(0, 600)}` : '');
  } catch (e) { check('restore', false, e.message); }
  await dev.disconnect();
}
console.log(failed ? `\n${failed} check(s) FAILED` : '\nall checks passed');
process.exit(failed ? 1 : 0);
