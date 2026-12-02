// 実機での追加検証: カスタム枠への保存・呼び出し、USB モード切り替えと再接続。
// USB モードを切り替えるあいだ数秒音が止まる。終了時に開始前の状態へ戻して確認する。
// 使い方: node tools/verify-device-extended.mjs [--skip-usb]   ※ server.py を起動しておくこと
import { T71Device } from '../js/device.js';
import { BridgeTransport } from '../js/transport.js';
import { hex, PRESET_INDEX, FILTER } from '../js/protocol.js';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const dev = new T71Device(new BridgeTransport(process.env.T71_URL ?? 'http://127.0.0.1:7171'));
dev.addEventListener('error', e => console.log('  device error:', e.detail.message));
let failed = 0;
const check = (name, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  ' + extra : ''}`); if (!ok) failed++; };
const TEST_NAME = 'T71Studio テスト';

// いちばん後ろの空き枠を使う(使用中の枠には触れない)
function freeSlot(key) {
  const mask = dev.eq[key].presetCfg.nameMask;
  for (let i = dev.customSlotCount(key) - 1; i >= 0; i--) if (!(mask & (1 << i))) return i;
  return -1;
}
const state = () => ({
  usrCfg: dev.eq.usr.groupCfg, spkCfg: dev.eq.spk.groupCfg, usrMask: dev.eq.usr.presetCfg.nameMask, spkMask: dev.eq.spk.presetCfg.nameMask,
  usr: hex(dev.eq.usr.presetBytes), spk: hex(dev.eq.spk.presetBytes), usb: dev.config.usb, names: JSON.stringify([dev.eq.usr.names, dev.eq.spk.names]),
});

async function reconnect(label) {
  for (let i = 0; i < 20 && dev.connected; i++) await sleep(250);          // 切断の検知を待つ
  if (dev.connected) await dev.transport.close().catch(() => {});
  const t0 = Date.now();
  let last;
  for (let i = 0; i < 25; i++) {
    await sleep(i === 0 ? 800 : 1200);
    try { await dev.connect(); console.log(`      ${label}: ${((Date.now() - t0) / 1000).toFixed(1)} 秒で再接続`); return true; } catch (e) { last = e; await dev.transport.close().catch(() => {}); }
  }
  console.log('      reconnect failed:', last?.message);
  return false;
}

await dev.connect();
const before = state();
const spk0 = structuredClone(dev.eq.spk.preset), usr0 = structuredClone(dev.eq.usr.preset);
const mode0 = dev.usbModeIndex;
console.log(`firmware ${dev.firmware}, USB mode ${mode0}, USR idx ${before.usrCfg.presetIdx}, SPK idx ${before.spkCfg.presetIdx} enable ${before.spkCfg.enable}`);

try {
  // ---- 1. SPK EQ のカスタム枠(SPK EQ が無効なら、値を変えても音は変わらない)
  const sSlot = freeSlot('spk');
  if (before.spkCfg.enable) console.log('SKIP  SPK slot test (SPK EQ is enabled; would be audible)');
  else if (sSlot < 0) console.log('SKIP  SPK slot test (no free slot)');
  else {
    const mod = structuredClone(spk0);
    mod.channels[0].bands[1] = { type: FILTER.Peak, freq: 2345, gain: -2.5, q: 3 };
    await dev.applyEq('spk', mod);
    await dev.savePreset('spk', sSlot, TEST_NAME);
    check(`SPK slot ${sSlot + 1}: saved with a Japanese name`, dev.eq.spk.names[sSlot] === TEST_NAME && !!(dev.eq.spk.presetCfg.nameMask & (1 << sSlot)), JSON.stringify(dev.eq.spk.names[sSlot]));
    check('SPK: preset index points at the saved slot', dev.eq.spk.groupCfg.presetIdx === PRESET_INDEX.Custom1 + sSlot, String(dev.eq.spk.groupCfg.presetIdx));
    await dev.applyEq('spk', spk0);                                   // いったん元の内容に戻してから呼び出す
    await dev.loadPreset('spk', PRESET_INDEX.Custom1 + sSlot);
    const b = dev.eq.spk.preset.channels[0].bands[1];
    check('SPK slot: load brings back the saved values', b.freq === 2345 && b.gain === -2.5 && Math.abs(b.q - 3) < 0.001, JSON.stringify(b));
    check('SPK: still disabled after save / load', dev.eq.spk.groupCfg.enable === 0);
    await dev.applyEq('spk', spk0);
    await dev.deletePresetName('spk', sSlot);
    check('SPK slot: name removed again', !(dev.eq.spk.presetCfg.nameMask & (1 << sSlot)));
  }

  // ---- 2. USR EQ のカスタム枠(現在の内容をそのまま保存 → 呼び出し。音は変わらない)
  const uSlot = freeSlot('usr');
  if (uSlot < 0) console.log('SKIP  USR slot test (no free slot)');
  else {
    await dev.savePreset('usr', uSlot, TEST_NAME);
    check(`USR slot ${uSlot + 1}: saved with a name`, dev.eq.usr.names[uSlot] === TEST_NAME);
    await dev.loadPreset('usr', PRESET_INDEX.Custom1 + uSlot);
    check('USR slot: load returns identical EQ data', hex(dev.eq.usr.presetBytes) === before.usr);
    await dev.deletePresetName('usr', uSlot);
    check('USR slot: name removed again', !(dev.eq.usr.presetCfg.nameMask & (1 << uSlot)));
    if (before.usrCfg.presetIdx <= 21 || (before.usrCfg.presetIdx >= PRESET_INDEX.Custom1 && before.usrCfg.presetIdx <= PRESET_INDEX.Custom20)) {
      await dev.loadPreset('usr', before.usrCfg.presetIdx);            // 元の番号に戻す
      if (hex(dev.eq.usr.presetBytes) !== before.usr) await dev.applyEq('usr', usr0);
    } else await dev.applyEq('usr', usr0);
  }

  // ---- 3. USB モード切り替え
  if (process.argv.includes('--skip-usb')) console.log('SKIP  USB mode switch');
  else {
    const other = mode0 === 1 ? 0 : 1;
    console.log(`      USB モード ${mode0} → ${other} に切り替えます(音が数秒止まります)`);
    await dev.setUsbMode(other);
    const ok1 = await reconnect('切り替え後');
    check('USB mode: device comes back after switching', ok1);
    if (ok1) {
      check(`USB mode: now reports mode ${other}`, dev.usbModeIndex === other, JSON.stringify(dev.config.usb));
      const want = other === 1 ? 5 : 1;
      check(`USR EQ has ${want} channel(s) in this mode`, dev.eq.usr.preset.nCh === want, String(dev.eq.usr.preset.nCh));
      // このモードの USR EQ を同じ内容で書き直し、番号も元へ戻す
      const cfgB = { ...dev.eq.usr.groupCfg }, bytesB = hex(dev.eq.usr.presetBytes), presetB = structuredClone(dev.eq.usr.preset);
      await dev.applyEq('usr', presetB);
      check(`USR EQ (${want}ch): identical rewrite verified by read-back`, hex(dev.eq.usr.presetBytes) === bytesB);
      if (cfgB.presetIdx !== PRESET_INDEX.UNKNOWN) {
        await dev.loadPreset('usr', cfgB.presetIdx);
        if (hex(dev.eq.usr.presetBytes) !== bytesB) await dev.applyEq('usr', presetB);
      }
      check('other mode: USR EQ left as it was', hex(dev.eq.usr.presetBytes) === bytesB && dev.eq.usr.groupCfg.enable === cfgB.enable,
        `idx ${cfgB.presetIdx} -> ${dev.eq.usr.groupCfg.presetIdx}`);
    }
    console.log(`      USB モードを ${mode0} に戻します`);
    if (dev.connected) await dev.setUsbMode(mode0);
    const ok2 = await reconnect('復帰後');
    check('USB mode: device comes back after switching back', ok2);
    if (ok2) check(`USB mode: back to mode ${mode0}`, dev.usbModeIndex === mode0);
  }
} catch (e) {
  check('no exception during tests', false, e.message);
} finally {
  try {
    if (!dev.connected) await dev.connect();
    await dev.refreshConfig(); await dev.refreshEq();
    if (dev.usbModeIndex === mode0) {
      if (hex(dev.eq.spk.presetBytes) !== before.spk) await dev.applyEq('spk', spk0);
      if (hex(dev.eq.usr.presetBytes) !== before.usr) await dev.applyEq('usr', usr0);
      await dev.refreshConfig(); await dev.refreshEq();
    }
    const after = state();
    const diff = Object.keys(before).filter(k => JSON.stringify(before[k]) !== JSON.stringify(after[k]));
    check('device state after the run equals the state before', diff.length === 0,
      diff.map(k => `${k}: ${JSON.stringify(before[k]).slice(0, 120)} -> ${JSON.stringify(after[k]).slice(0, 120)}`).join(' ; '));
  } catch (e) { check('restore', false, e.message); }
  await dev.disconnect().catch(() => {});
}
console.log(failed ? `\n${failed} check(s) FAILED` : '\nall checks passed');
process.exit(failed ? 1 : 0);
