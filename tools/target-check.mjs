// 複数のデータベースでターゲット曲線まで取得できるかを確認する(ネットワークを使う)
import * as S from '../js/squig.js';
const dbs = await S.loadDatabases();
const pick = process.argv.slice(2).length ? process.argv.slice(2) : ['superreview/', 'aden/', 'aden/headphones/', 'achoreviews/', 'listener/', 'superreview/headphones/', 'timtuned/', 'sl0the/', 'bakkwatan/', 'ish/'];
let ok = 0, n = 0;
for (const id of pick) {
  const db = dbs.find(d => d.id.toLowerCase() === id.toLowerCase());
  if (!db) { console.log(id, 'not in list'); continue; }
  n++;
  try {
    const names = await S.loadTargetList(db.base);
    const def = S.pickDefaultTarget(names, db.type);
    if (!def) { console.log(db.id, db.type, 'targets: none listed'); continue; }
    const t = await S.loadTarget(db.base, def);
    ok++;
    console.log(db.id, db.type, `targets ${names.length} -> "${def}" ok (${t.freq.length} pts)`);
  } catch (e) { console.log(db.id, db.type, 'FAILED', e.message.slice(0, 120)); }
}
console.log(`ok ${ok}/${n}`);
