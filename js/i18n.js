// 多言語対応。原文(日本語)をそのままキーにする方式:
//   $t('T71 に接続')           → 選択中の言語の訳、なければ英語、なければ原文
//   $t('{0} 件を読み込みました', [n])  → {0} {1} … を引数で置き換える
// 訳は js/locales/<言語>.js にあり、起動時(boot.js)に画面より先に読み込む。
// 言語を切り替えるとページを読み直すので、モジュール読み込み時に $t() を呼んでよい。

export const LANGUAGES = [
  ['ja', '日本語'], ['en', 'English'], ['zh-CN', '简体中文'], ['zh-TW', '繁體中文'], ['ko', '한국어'],
  ['es', 'Español'], ['fr', 'Français'], ['de', 'Deutsch'], ['pt-BR', 'Português (Brasil)'], ['ru', 'Русский'],
];
const STORAGE_KEY = 't71studio.lang';
const SOURCE_LANG = 'ja';
const FALLBACK_LANG = 'en';

let current = SOURCE_LANG;
let dict = null;          // 選択中の言語の訳
let fallback = null;      // 英語の訳(選択中の言語に無い文の代わり)

const fill = (text, params) => (params === undefined ? text
  : text.replace(/\{(\d+)\}/g, (m, i) => (i in params ? String(params[i]) : m)));

// 名前を $t にしているのは、t という局所変数(map の引数など)と衝突させないため
export function $t(source, params) {
  return fill(dict?.[source] ?? fallback?.[source] ?? source, Array.isArray(params) || params === undefined ? params : [params]);
}

export const currentLanguage = () => current;
// 日付・数値の表示に使うロケール名
export const localeTag = () => (current === 'ja' ? 'ja-JP' : current);

// 保存済みの選択 → ブラウザの言語 → 日本語 の順で決める
export function detectLanguage() {
  const known = LANGUAGES.map(([code]) => code);
  // アドレスの #lang=en で一時的に指定できる(保存はしない。説明用の画面写真などに使う)
  const fromHash = /(?:^|[#&])lang=([\w-]+)/.exec(globalThis.location?.hash ?? '')?.[1];
  if (known.includes(fromHash)) return fromHash;
  let saved = null;
  try { saved = globalThis.localStorage?.getItem(STORAGE_KEY); } catch { /* 保存領域が使えない */ }
  if (known.includes(saved)) return saved;
  for (const pref of globalThis.navigator?.languages ?? []) {
    if (known.includes(pref)) return pref;
    const lower = pref.toLowerCase();
    if (lower.startsWith('zh')) return /tw|hk|mo|hant/.test(lower) ? 'zh-TW' : 'zh-CN';
    if (lower.startsWith('pt')) return 'pt-BR';
    const base = known.find(code => code === lower.split('-')[0]);
    if (base) return base;
  }
  return SOURCE_LANG;
}

async function load(code) {
  if (code === SOURCE_LANG) return null;
  try { return (await import(`./locales/${code}.js`)).default; } catch (e) { console.error(`locale ${code} could not be loaded`, e); return null; }
}

export async function initI18n(code = detectLanguage()) {
  current = code;
  [dict, fallback] = await Promise.all([load(code), code === FALLBACK_LANG || code === SOURCE_LANG ? null : load(FALLBACK_LANG)]);
  if (globalThis.document) document.documentElement.lang = code;
  return code;
}

// 項目の列挙(「A と B」「A, B and C」など)を表示言語の作法でつなぐ
export function joinList(items) {
  try { return new Intl.ListFormat(localeTag(), { style: 'long', type: 'conjunction' }).format(items); } catch { return items.join(', '); }
}

export function setLanguage(code) {
  try { localStorage.setItem(STORAGE_KEY, code); } catch { /* 保存できなくても切り替えは行う */ }
  location.reload();
}
