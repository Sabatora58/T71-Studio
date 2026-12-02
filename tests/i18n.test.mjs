import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { extractKeys } from '../tools/i18n-extract.mjs';
import { LANGUAGES, $t, initI18n } from '../js/i18n.js';

const keys = [...extractKeys().keys()];
const localeDir = new URL('../js/locales/', import.meta.url);
const present = existsSync(localeDir) ? readdirSync(localeDir).filter(f => f.endsWith('.js')).map(f => f.slice(0, -3)) : [];
const placeholders = s => [...s.matchAll(/\{\d+\}/g)].map(m => m[0]).sort().join(',');
const edge = s => [/^\s*/.exec(s)[0], /\s*$/.exec(s)[0]];
// 訳さず原文の表記を残す語(製品名・規格名など)。原文に含まれていれば訳にも含まれていること。
const KEEP = ['T71', 'USR EQ', 'SPK EQ', 'squig.link', 'HRTF', 'WebHID', '2.0ch', '7.1ch', 'PS5', 'AutoEq', 'Dolby Atmos for Headphones', 'QX-OVER', 'LFE'];

test('source strings are extracted', () => {
  assert.ok(keys.length > 300, String(keys.length));
});

for (const code of present) {
  test(`locale ${code}: complete, placeholders and spacing preserved`, async () => {
    const dict = (await import(new URL(`${code}.js`, localeDir))).default;
    const problems = [];
    for (const k of keys) {
      const v = dict[k];
      if (typeof v !== 'string' || !v.trim()) { problems.push(`missing: ${JSON.stringify(k)}`); continue; }
      if (placeholders(v) !== placeholders(k)) problems.push(`placeholders differ: ${JSON.stringify(k)} -> ${JSON.stringify(v)}`);
      if (JSON.stringify(edge(v)) !== JSON.stringify(edge(k))) problems.push(`leading/trailing space differs: ${JSON.stringify(k)} -> ${JSON.stringify(v)}`);
      for (const word of KEEP) if (k.includes(word) && !v.includes(word)) problems.push(`"${word}" must stay untranslated: ${JSON.stringify(k)} -> ${JSON.stringify(v)}`);
      if (code !== 'zh-CN' && code !== 'zh-TW' && /[぀-ヿ]/.test(v)) problems.push(`Japanese kana left in translation: ${JSON.stringify(v)}`);
    }
    const extra = Object.keys(dict).filter(k => !keys.includes(k));
    if (extra.length) problems.push(`unused keys (${extra.length}): ${extra.slice(0, 5).map(k => JSON.stringify(k)).join(', ')}`);
    assert.equal(problems.length, 0, `\n${problems.slice(0, 40).join('\n')}\n(${problems.length} problem(s) in ${code})`);
  });
}

test('every selectable language has a locale file', () => {
  const missing = LANGUAGES.map(([code]) => code).filter(code => code !== 'ja' && !present.includes(code));
  assert.deepEqual(missing, []);
});

test('$t falls back to the Japanese source and fills placeholders', async () => {
  await initI18n('ja');
  assert.equal($t('{0} 件を読み込みました', [3]), '3 件を読み込みました');
  assert.equal($t('存在しない文'), '存在しない文');
  if (present.includes('en')) {
    await initI18n('en');
    assert.notEqual($t('T71 に接続'), 'T71 に接続');
    assert.equal($t('存在しない文'), '存在しない文');
    await initI18n('ja');
  }
});
