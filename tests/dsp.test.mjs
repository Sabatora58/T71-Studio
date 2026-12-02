import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as D from '../js/dsp.js';
import { FILTER } from '../js/protocol.js';

const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} ${a} vs ${b}`);
const fx = n => readFileSync(new URL('./fixtures/' + n, import.meta.url), 'utf8');

test('biquad responses match their definitions', () => {
  near(D.bandResponse({ type: FILTER.Peak, freq: 1000, gain: 6, q: 1.4 }, [1000])[0], 6, 0.01, 'peak centre');
  near(D.bandResponse({ type: FILTER.Peak, freq: 1000, gain: -9, q: 3 }, [1000])[0], -9, 0.01, 'cut centre');
  near(D.bandResponse({ type: FILTER.Peak, freq: 1000, gain: 6, q: 1.4 }, [20])[0], 0, 0.05, 'peak far');
  const ls = D.bandResponse({ type: FILTER.LS, freq: 105, gain: 5, q: 0.7 }, [10, 105, 10000]);
  near(ls[0], 5, 0.15, 'LS plateau'); near(ls[1], 2.5, 0.1, 'LS midpoint'); near(ls[2], 0, 0.05, 'LS far');
  const hs = D.bandResponse({ type: FILTER.HS, freq: 8000, gain: -4, q: 0.7 }, [100, 8000]);
  near(hs[0], 0, 0.05, 'HS far'); near(hs[1], -2, 0.1, 'HS midpoint');
  near(D.bandResponse({ type: FILTER.LPF, freq: 1000, gain: 0, q: Math.SQRT1_2 }, [1000])[0], -3.01, 0.05, 'LPF -3dB');
  near(D.bandResponse({ type: FILTER.HPF, freq: 1000, gain: 0, q: Math.SQRT1_2 }, [1000])[0], -3.01, 0.05, 'HPF -3dB');
  assert.equal(D.bandResponse({ type: FILTER.Bypass, freq: 1000, gain: 9, q: 1 }, [1000])[0], 0);
});

test('safe pre-gain cancels the highest boost', () => {
  const ch = { preGain: 0, bands: [{ type: FILTER.Peak, freq: 3000, gain: 4.5, q: 1 }] };
  const pg = D.safePreGain(ch);
  assert.ok(pg <= -4.5 && pg >= -4.9, String(pg));
  assert.ok(Math.max(...D.channelResponse({ ...ch, preGain: pg }, D.logGrid())) <= 0);
  assert.equal(D.safePreGain({ preGain: 0, bands: [{ type: FILTER.Peak, freq: 100, gain: -3, q: 1 }] }), 0);
});

test('curve text parser handles REW exports, headers and decimal variants', () => {
  const c = D.parseCurveText(fx('synthetic-iem L.txt'));
  assert.ok(c.freq.length > 400 && c.freq[0] >= 20 && c.freq.at(-1) <= 20000);
  const csv = 'Frequency,SPL\n' + Array.from({ length: 10 }, (_, i) => `${100 * (i + 1)},${i}`).join('\n');
  assert.equal(D.parseCurveText(csv).db[9], 9);
  assert.throws(() => D.parseCurveText('hello\nworld'));
});

test('autoEq recovers a synthetic deviation', () => {
  const freq = D.logGrid(20, 20000, 48);
  const target = { freq, db: freq.map(() => 0) };
  const dev = D.channelResponse({ preGain: 0, bands: [
    { type: FILTER.Peak, freq: 200, gain: 5, q: 1 }, { type: FILTER.Peak, freq: 3000, gain: -6, q: 2 }, { type: FILTER.LS, freq: 105, gain: 4, q: 0.7 }] }, freq);
  const r = D.autoEq({ freq, db: dev }, target);
  console.log('synthetic rms', r.rmsBefore.toFixed(2), '->', r.rmsAfter.toFixed(2), 'filters', r.filterCount);
  assert.ok(r.rmsAfter < 0.5 && r.rmsAfter < r.rmsBefore / 5);
});

test('autoEq on a measurement file respects every limit', () => {
  const r = D.autoEq(D.parseCurveText(fx('synthetic-iem L.txt')), D.parseCurveText(fx('synthetic-target.txt')));
  console.log('real rms', r.rmsBefore.toFixed(2), '->', r.rmsAfter.toFixed(2), 'preGain', r.channel.preGain);
  console.log(r.channel.bands.map(b => `${['OFF','LP','HP','LS','HS','PK'][b.type]} ${b.freq}Hz ${b.gain}dB Q${b.q}`).join(' | '));
  assert.equal(r.channel.bands.length, 10);
  assert.ok(r.rmsAfter < r.rmsBefore * 0.6);
  for (const b of r.channel.bands) {
    assert.ok(b.gain <= 6 && b.gain >= -12 && b.freq >= 20 && b.freq <= 16000 && b.q >= 0.4 && b.q <= 5, JSON.stringify(b));
  }
  assert.ok(Math.max(...D.channelResponse(r.channel, D.logGrid())) <= 0.001, 'no clipping after pre-gain');
});
