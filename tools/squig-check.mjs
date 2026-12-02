// squig.link 連携の実地確認(ネットワークを使う)。使い方: node tools/squig-check.mjs "検索語"
import * as S from '../js/squig.js';
import { autoEq, averageCurves } from '../js/dsp.js';

const query = process.argv[2] ?? 'mangird top';
const t0 = Date.now();
const dbs = await S.loadDatabases();
console.log('databases', dbs.length, Object.entries(dbs.reduce((m, d) => (m[d.type] = (m[d.type] ?? 0) + 1, m), {})));
const index = await S.buildIndex(dbs);
console.log('entries', index.entries.length, 'failed', index.failed.length, index.failed.slice(0, 12).join(' '), `${((Date.now() - t0) / 1000).toFixed(1)}s`);
console.log('index size (JSON)', (JSON.stringify(index).length / 1e6).toFixed(1), 'MB');
const hits = S.searchIndex(index.entries, query);
console.log(`search "${query}":`, hits.length);
for (const h of hits.slice(0, 12)) console.log('  ', h.typeLabel, '|', h.brand, h.name, '|', h.source, '|', h.files.length, 'files');
if (hits.length) {
  const h = hits[0];
  const m = await S.loadMeasurement(h);
  console.log('measurement', h.source, 'L', m.L?.freq.length, 'R', m.R?.freq.length);
  const targets = await S.loadTargetList(h.base).catch(e => (console.log('target list failed', e.message), []));
  const pick = S.pickDefaultTarget(targets, h.type);
  console.log('targets', targets.length, targets.slice(0, 10), '-> default', pick);
  if (pick) {
    const target = await S.loadTarget(h.base, pick);
    const r = autoEq(averageCurves([m.L, m.R].filter(Boolean)), target);
    console.log('autoEq rms', r.rmsBefore.toFixed(2), '->', r.rmsAfter.toFixed(2), 'preGain', r.channel.preGain, 'filters', r.filterCount);
  }
}
