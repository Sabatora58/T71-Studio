// 起動順: 先に表示言語の訳を読み込み、そのあとで画面を読み込む。
// (画面側はモジュール読み込み時に $t() を呼ぶため、この順番が必要)
import { initI18n } from './i18n.js';

await initI18n();
await import('./ui.js');
