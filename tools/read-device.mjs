// 実機の現在の設定を読み出して要約を表示する(書き込みは行わない)。
// 使い方: node tools/read-device.mjs [--save backup.json]   ※ server.py を起動しておくこと
import { writeFileSync } from 'node:fs';
import { T71Device } from '../js/device.js';
import { BridgeTransport } from '../js/transport.js';
import { FILTER_CODE } from '../js/protocol.js';

const base = process.env.T71_URL ?? 'http://127.0.0.1:7171';
const dev = new T71Device(new BridgeTransport(base));
dev.addEventListener('error', e => console.log('ERROR', e.detail.message));
await dev.connect();
const fmt = ch => `pre ${ch.preGain}dB | ` + ch.bands.map(b => `${FILTER_CODE[b.type]} ${b.freq}Hz ${b.gain}dB Q${b.q.toFixed(2)}`).join(' | ');
console.log('firmware', dev.firmware, 'usbMode', dev.usbModeIndex, 'product', dev.transport.product);
console.log('usb cfg', JSON.stringify(dev.config.usb));
console.log('aud sts', JSON.stringify({ ...dev.status.aud, rms: undefined }));
console.log('dac cfg', JSON.stringify(dev.config.dac));
const v = dev.status.vol;
console.log('vol snk master', v.snk_master_dB60 / 60, 'limit', v.snk_limit_dB60 / 60, 'ch', v.snk_ch_dB60.map(x => x / 60), 'trim', v.snk_trim_dB10, 'lfeBoost', v.snk_lfeBoost, 'muteMask', v.snk_chMuteMask);
console.log('vol src master', v.src_master_dB60 / 60, 'ch', v.src_ch_dB60.map(x => x / 60), 'mode', v.mode, 'vrms', v.vrms_x1000 / 1000);
for (const k of ['usr', 'spk']) {
  const e = dev.eq[k];
  console.log(`--- ${k}: cfg`, JSON.stringify(e.groupCfg), 'nameMask', e.presetCfg.nameMask.toString(2), 'names', JSON.stringify(e.names));
  console.log(`    nCh ${e.preset.nCh} xfeed ${e.preset.xfeedFront}/${e.preset.xfeedBack} mute ${e.preset.muteMask} imp ${e.preset.impedance} sens ${e.preset.sensitivity}`);
  e.preset.channels.forEach((c, i) => console.log(`    ch${i}: ${fmt(c)}`));
}
const i = process.argv.indexOf('--save');
if (i > 0) {
  writeFileSync(process.argv[i + 1], JSON.stringify({ savedAt: new Date().toISOString(), firmware: dev.firmware, config: dev.config, status: { vol: dev.status.vol, usb: dev.status.usb },
    eq: Object.fromEntries(['usr', 'spk'].map(k => [k, { groupCfg: dev.eq[k].groupCfg, presetCfg: dev.eq[k].presetCfg, names: dev.eq[k].names, preset: dev.eq[k].preset, presetHex: Buffer.from(dev.eq[k].presetBytes).toString('hex') }])) }, null, 1));
  console.log('saved', process.argv[i + 1]);
}
await dev.disconnect();
process.exit(0);
