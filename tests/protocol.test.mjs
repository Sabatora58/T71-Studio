import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as P from '../js/protocol.js';

const cap = JSON.parse(readFileSync(new URL('./fixtures/capture-fw159.json', import.meta.url)));
const pk = cmd => cap.log.filter(e => e.cmd === cmd).map(e => P.unhex(e.data));

test('init response decodes firmware version and status', () => {
  const init = P.decodeInit(pk('0x0101')[0]);
  assert.equal(init.deviceId, P.DEVICE_ID_T71);
  assert.ok(init.ok);
  assert.deepEqual([init.version.major, init.version.minor, init.version.revision], [1, 5, 9]);
  assert.deepEqual([init.version.year, init.version.month, init.version.day], [26, 3, 4]);
  assert.equal(init.status.aud.fs, 44100);
  assert.equal(init.status.batt.level, 100);
  console.log('init status', JSON.stringify(init.status.usb), JSON.stringify({ ...init.status.aud, rms: undefined }));
});

test('config response decodes and every struct re-encodes bit-exactly', () => {
  const raw = pk('0x0121')[0];
  const { parts, consumed } = P.decodeConfig(raw);
  assert.equal(consumed, raw.length);
  let p = 1;
  for (const [k, s] of [['sys', 'cfgSys'], ['batt', 'cfgBatt'], ['usb', 'cfgUsb'], ['aud', 'cfgAud'], ['lcd', 'cfgLcd'], ['dac', 'cfgDac']]) {
    const enc = P.STRUCT[s].encode(parts[k]);
    assert.equal(P.hex(enc), P.hex(raw.subarray(p, p + enc.length)), k);
    p += enc.length;
  }
  for (const g of ['usr', 'spk']) {
    p++;
    for (const [k, s] of [['groupCfg', 'eqGroupCfg'], ['presetCfg', 'eqPresetCfg']]) {
      const enc = P.STRUCT[s].encode(parts.eq[g][k]);
      assert.equal(P.hex(enc), P.hex(raw.subarray(p, p + enc.length)), g + k);
      p += enc.length;
    }
  }
  console.log('cfg', JSON.stringify(parts));
});

test('EQ presets reassemble, decode and re-encode bit-exactly', () => {
  const asm = new P.EqPresetAssembler();
  const done = pk('0x0128').map(d => asm.push(d)).filter(Boolean);
  assert.equal(done.length, 2);
  for (const { group, bytes } of done) {
    const preset = P.decodeEqPreset(bytes);
    assert.ok(P.validChannelCount(group, preset.nCh));
    assert.equal(P.hex(P.encodeEqPreset(preset)), P.hex(bytes));
    const chunks = P.chunkEqPreset(group, bytes);
    const original = pk('0x0128').filter(d => (d[0] & 7) === group);
    assert.deepEqual(chunks.map(P.hex), original.map(P.hex));
    console.log('group', group, 'nCh', preset.nCh, 'type', preset.type, 'xfeed', preset.xfeedFront, preset.xfeedBack,
      'imp', preset.impedance, 'sens', preset.sensitivity, JSON.stringify(preset.channels[0]));
  }
});

test('status mask is split so each response fits one packet', () => {
  const masks = P.splitMask(P.statusItems(), 0xff);
  assert.equal(masks.reduce((a, b) => a | b, 0), 0x7f);
  for (const m of masks) {
    const size = 1 + P.statusItems().filter(i => i.mask & m).reduce((a, i) => a + i.size, 0);
    assert.ok(size <= P.MAX_PACKET, `mask ${m} size ${size}`);
  }
  assert.deepEqual(P.splitMask(P.configItems(), 0xff), [0x7f]);
});

test('framing round trip and bit writer handles signed and 32-bit values', () => {
  const body = P.frameCommand(P.CMD.ReqEqPreset, [3]);
  assert.equal(body.length, 127);
  assert.deepEqual(P.unframeReport(body), { cmd: 0x0123, data: Uint8Array.from([3]) });
  const st = P.STRUCT.stsSys;
  const v = { armClock: 0xfedcba98, dspClock: 1, powerSource: 2, errCode: 255, errArg: 0, crashed: 1, _rsv: 0 };
  assert.deepEqual(st.decode(st.encode(v)), v);
  const g = P.STRUCT.eqGroupCfg;
  assert.equal(g.decode(g.encode({ ver: 1, headroom: -120, presetIdx: 255, enable: 1, invMask: 0, _rsv1: 0 })).headroom, -120);
});

test('preset name payload never splits a UTF-8 character', () => {
  const pl = P.build.eqPresetName(0, 2, 'あ'.repeat(11));     // 33 bytes -> 30
  assert.equal(pl[2], 30);
  assert.equal(P.decodePresetName(pl).name, 'あ'.repeat(10));
});
