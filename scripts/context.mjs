// 毎晩の教材生成タスク向け：次の1日分を作るのに必要な参照情報を出力する
//   node scripts/context.mjs            … 概要（直近14日・申し送り・再出題候補・例文補完候補）
//   node scripts/context.mjs --search 語  … 既出フレームの検索（重複確認用）
import { loadAll, normKey } from './lib.mjs';

const { index, expr } = loadAll();
const byId = new Map(expr.items.map(e => [e.id, e]));
const args = process.argv.slice(2);

if (args[0] === '--search') {
  const q = normKey(args.slice(1).join(' '));
  const hits = expr.items.filter(e => normKey(e.frame).includes(q) || (e.aliases || []).some(a => normKey(a).includes(q)));
  for (const e of hits) console.log(`${e.id}\t${e.frame}\t出題${e.days.length}回（Day ${e.days.join(',')}）`);
  if (!hits.length) console.log('該当なし');
  process.exit(0);
}

const N = index.latestDay + 1;
const days = [...index.days].sort((a, b) => a.day - b.day);
const recent = days.filter(d => d.day >= N - 14);
const out = [];
out.push(`# 次に作るのは Day ${N}`);
out.push(`- 直前のDay：${index.latestDay}（${days.at(-1).date}）`);
out.push(`- 表現の総数：${expr.items.length}`);
out.push('');
out.push('## 直近14日の場面（この組み合わせは避ける）');
for (const d of recent) out.push(`- Day ${d.day}：` + d.scenes.map(s => `${s.title}［${s.channel}］`).join(' / '));
out.push('');
out.push(`## 前回の申し送り（Day ${index.handoff?.day ?? '-'}）`);
out.push(index.handoff?.text || 'なし');
out.push('');

const lastSeen = e => Math.max(...e.days);
const fmt = e => `- ${e.id}｜${e.frame}｜出題${e.days.length}回・最終Day ${lastSeen(e)}｜${e.scene}［${e.channel || '—'}］`;
const pick = (from, to) => expr.items.filter(e => e.days.some(x => x >= from && x <= to));
out.push('## 再出題の候補');
for (const [label, a, b] of [['3日前前後', N - 4, N - 2], ['7日前前後', N - 8, N - 6], ['14日前前後', N - 15, N - 13]]) {
  out.push(`### ${label}（Day ${a}〜${b}）`);
  const list = pick(a, b).filter(e => lastSeen(e) <= b).sort((x, y) => x.days.length - y.days.length).slice(0, 12);
  out.push(...(list.length ? list.map(fmt) : ['- なし']));
}
out.push('### 出題1回だけで間隔が空いている表現（古い順・上位12）');
out.push(...expr.items.filter(e => e.days.length === 1 && lastSeen(e) < N - 14).sort((x, y) => lastSeen(x) - lastSeen(y)).slice(0, 12).map(fmt));
out.push('');
out.push('## 例文の補完候補（例文が未登録の古い表現・上位8）');
out.push(...expr.items.filter(e => !e.examples?.length).sort((x, y) => x.firstDay - y.firstDay).slice(0, 8).map(e => `- ${e.id}｜${e.frame}｜${e.ja}｜${e.scene}`));
const filled = expr.items.filter(e => e.examples?.length).length;
out.push(`（例文登録済み：${filled}/${expr.items.length}）`);
out.push('');
out.push('## 直近14日に出た表現（再出題は2週間以上空ける）');
const seen = new Set();
for (const d of recent) for (const s of d.scenes) for (const r of s.expr) if (!seen.has(r.id)) { seen.add(r.id); const e = byId.get(r.id); out.push(`- ${e.id}｜${e.frame}｜出題${e.days.length}回`); }
console.log(out.join('\n'));
