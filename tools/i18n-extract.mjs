// ソース中の $t('…') から翻訳対象の原文を集める。
// 使い方: node tools/i18n-extract.mjs   → 原文の一覧を tools/i18n-keys.json に書く
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const root = new URL('../js/', import.meta.url);
const RE = /\$t\(\s*('(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*")/g;

export function sourceFiles() {
  return [...readdirSync(root), ...readdirSync(new URL('ui/', root)).map(f => 'ui/' + f)].filter(f => f.endsWith('.js'));
}

// 戻り値: Map(原文 → 最初に出てくるファイル)
export function extractKeys() {
  const keys = new Map();
  for (const f of sourceFiles()) {
    const src = readFileSync(new URL(f, root), 'utf8');
    for (const m of src.matchAll(RE)) {
      const text = new Function(`return ${m[1]}`)();
      if (!keys.has(text)) keys.set(text, f);
    }
  }
  return keys;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const keys = extractKeys();
  writeFileSync(new URL('./i18n-keys.json', import.meta.url), JSON.stringify([...keys].map(([text, file]) => ({ text, file })), null, 1));
  console.log(keys.size, 'strings');
}
