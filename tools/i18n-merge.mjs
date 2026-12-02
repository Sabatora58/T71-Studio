// 訳の差分を locale ファイルへ取り込む。
//   node tools/i18n-merge.mjs --missing <lang>            … まだ訳の無い原文を JSON 配列で表示
//   node tools/i18n-merge.mjs <lang> <translations.json>  … { "原文": "訳" } を取り込み、使われなくなった訳を削除
// 出力の並びは tools/i18n-keys.json(ソースでの出現順)に揃える。
import { readFileSync, writeFileSync } from 'node:fs';
import { extractKeys } from './i18n-extract.mjs';

const args = process.argv.slice(2);
const keys = [...extractKeys().keys()];
const file = lang => new URL(`../js/locales/${lang}.js`, import.meta.url);
const load = async lang => (await import(`${file(lang).href}?t=${Date.now()}`)).default;

if (args[0] === '--missing') {
  const dict = await load(args[1]);
  console.log(JSON.stringify(keys.filter(k => typeof dict[k] !== 'string' || !dict[k].trim()), null, 1));
} else {
  const [lang, path] = args;
  const dict = await load(lang);
  const add = JSON.parse(readFileSync(path, 'utf8').replace(/^﻿/, ''));
  const head = readFileSync(file(lang), 'utf8').split('export default')[0];
  const lines = [], missing = [];
  for (const k of keys) {
    const v = add[k] ?? dict[k];
    if (typeof v !== 'string' || !v.trim()) { missing.push(k); continue; }
    lines.push(`  ${JSON.stringify(k)}: ${JSON.stringify(v)},`);
  }
  writeFileSync(file(lang), `${head}export default {\n${lines.join('\n')}\n};\n`);
  console.log(`${lang}: ${lines.length} strings written, ${missing.length} still missing, ${Object.keys(add).filter(k => !keys.includes(k)).length} unknown keys ignored`);
}
