// データ全体の整合性を検査する（GitHub Actions とタスクの最後に実行する）
import { join } from 'node:path';
import { DATA, readJSON, exists, loadAll } from './lib.mjs';

const { index, expr } = loadAll();
const errors = [];
const ids = new Set();
for (const e of expr.items) {
  if (ids.has(e.id)) errors.push(`表現IDが重複: ${e.id}`);
  ids.add(e.id);
  if (!e.frame || !e.ja) errors.push(`${e.id}: frame / ja がない`);
}
const dayNums = new Set();
for (const d of index.days) {
  if (dayNums.has(d.day)) errors.push(`Dayが重複: ${d.day}`);
  dayNums.add(d.day);
  for (const s of d.scenes) for (const r of s.expr) if (!ids.has(r.id)) errors.push(`Day ${d.day}: 未登録の表現 ${r.id}`);
  if (d.file) {
    const p = join(DATA, d.file);
    if (!exists(p)) errors.push(`Day ${d.day}: ${d.file} がない`);
    else { const doc = readJSON(p); if (doc.day !== d.day) errors.push(`${d.file}: day が一致しない`); }
  }
}
if (index.latestDay !== Math.max(...dayNums)) errors.push('latestDay が最新のDayと一致しない');
if (errors.length) { console.error(errors.join('\n')); process.exit(1); }
console.log(`OK：${index.days.length}日分・${expr.items.length}表現（最新 Day ${index.latestDay}）`);
