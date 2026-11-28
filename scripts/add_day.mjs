// 毎晩の教材生成タスク向け：下書きJSONを検査し、1日分をデータに追加する
//   node scripts/add_day.mjs drafts/day.json [--dry-run]
// 失敗した場合は何も書き込まない。やり直すときは下書きを直して再実行する。
// 同じDayを入れ直す場合は、先に `git checkout -- data/` で元に戻してから実行する。
import { join } from 'node:path';
import { DATA, CHANNELS, readJSON, writeJSON, exists, loadAll, saveAll, normKey, buildKeyMap, nextExprNumber, exprId, dayFile } from './lib.mjs';

const [draftPath, flag] = process.argv.slice(2);
if (!draftPath) { console.error('使い方: node scripts/add_day.mjs <下書きJSON> [--dry-run]'); process.exit(2); }
const dry = flag === '--dry-run';
const draft = readJSON(draftPath);
const { index, expr } = loadAll();
const errors = [], warns = [];
const err = m => errors.push(m), warn = m => warns.push(m);

const N = index.latestDay + 1;
if (draft.day !== N) err(`day は ${N} であるべきだが ${draft.day} になっている`);
if (index.days.some(d => d.day === draft.day)) err(`Day ${draft.day} は既に登録されている（git checkout -- data/ で戻してから再実行する）`);
if (!/^\d{4}-\d{2}-\d{2}$/.test(draft.date || '')) err('date は YYYY-MM-DD 形式にする');
if (!Array.isArray(draft.scenes) || draft.scenes.length !== 3) err('scenes はちょうど3つにする');
if (!draft.handoff || typeof draft.handoff !== 'string') err('handoff（次回への申し送り）を文字列で入れる。なければ「なし」');

const keyMap = buildKeyMap(expr.items);
const byId = new Map(expr.items.map(e => [e.id, e]));
let nextNo = nextExprNumber(expr.items);
const channels = new Set();
const newItems = [];
const touched = [];

const isStrArr = (a, min) => Array.isArray(a) && a.length >= min && a.every(x => typeof x === 'string' && x.trim());

(draft.scenes || []).forEach((s, si) => {
  const where = `scenes[${si}]`;
  if (!s.title) err(`${where}.title がない`);
  if (!s.setting) err(`${where}.setting（場面設定・日本語1〜2行）がない`);
  if (!CHANNELS.includes(s.channel)) err(`${where}.channel は ${CHANNELS.join(' / ')} のいずれか`);
  channels.add(s.channel);
  const d = s.dialogue || {};
  let text = '';
  if (s.channel === 'Outlook') {
    if (d.kind !== 'mail') err(`${where}.dialogue.kind は Outlook なら "mail"`);
    if (!Array.isArray(d.mails) || d.mails.length !== 2) err(`${where}.dialogue.mails はメール1通＋返信1通の2件`);
    for (const [mi, m] of (d.mails || []).entries()) {
      for (const k of ['from', 'to', 'subject', 'body']) if (!m[k]) err(`${where}.dialogue.mails[${mi}].${k} がない`);
      text += '\n' + (m.body || '');
    }
  } else {
    if (d.kind !== 'chat') err(`${where}.dialogue.kind は Teams・会議 なら "chat"`);
    const n = (d.lines || []).length;
    if (n < 12 || n > 20) err(`${where}.dialogue.lines は6〜10往復（12〜20行）にする（現在 ${n} 行）`);
    for (const [li, l] of (d.lines || []).entries()) { if (!l.who || !l.text) err(`${where}.dialogue.lines[${li}] に who と text が必要`); text += '\n' + (l.text || ''); }
  }
  const speakers = s.channel === 'Outlook' ? (d.mails || []).map(m => m.from) : (d.lines || []).map(l => l.who);
  if (!d.learner || !speakers.includes(d.learner)) err(`${where}.dialogue.learner は話者（Outlookなら from）のいずれかにする`);
  const bolds = (text.match(/\*\*[^*]+\*\*/g) || []).length;
  if (!Array.isArray(s.items) || s.items.length !== 3) err(`${where}.items はちょうど3つにする`);
  if (bolds < (s.items || []).length) err(`${where} の会話に太字（**…**）が ${bolds} 箇所しかない。3問の答えを太字にする`);

  (s.items || []).forEach((it, ii) => {
    const w = `${where}.items[${ii}]`;
    if (!it.ja) err(`${w}.ja（クイズの日本語）がない`);
    if (!it.frame || !it.frame.includes('___') && !/[.?!]$/.test(it.frame)) warn(`${w}.frame に ___ がない（差し替えのない定型なら問題ない）: ${it.frame}`);
    if (!it.tone) err(`${w}.tone（温度感）がない`);
    if (!isStrArr(it.examples, 2)) err(`${w}.examples は文字列2つ（1つ目＝チャット・口頭、2つ目＝メール寄り）`);
    if (!isStrArr(it.subs, 2)) err(`${w}.subs（差し替え候補）を2〜3個入れる`);
    let e = it.expr ? byId.get(it.expr) : keyMap.get(normKey(it.frame || ''));
    if (it.expr && !e) err(`${w}.expr ${it.expr} は存在しない`);
    if (e && !it.review) warn(`${w} は既出表現 ${e.id}（${e.frame}）と一致したため【再】として扱う`);
    if (!e && it.review) err(`${w} は review:true だが既出表現が見つからない。expr にIDを入れる（node scripts/context.mjs --search で検索）: ${it.frame}`);
    if (!e && it.frame) {
      e = { id: exprId(nextNo++), frame: it.frame, ja: it.ja, scene: s.title, channel: s.channel, firstDay: draft.day, days: [], tone: '', examples: [], subs: [] };
      newItems.push(e); keyMap.set(normKey(e.frame), e); byId.set(e.id, e);
    }
    if (e) { it.expr = e.id; it.review = e.firstDay !== draft.day; touched.push({ e, it, scene: s }); }
  });
});
if (channels.size < 2) err('3場面のチャネルは少なくとも2種類にする');

for (const [bi, b] of (draft.backfill || []).entries()) {
  const e = byId.get(b.expr);
  if (!e) { err(`backfill[${bi}].expr ${b.expr} は存在しない`); continue; }
  if (!isStrArr(b.examples, 2)) err(`backfill[${bi}].examples は文字列2つ以上`);
  if (!b.tone) err(`backfill[${bi}].tone がない`);
}
if (!(draft.backfill || []).length) warn('backfill（過去表現の例文補完）が空である');

for (const w of warns) console.log('注意: ' + w);
if (errors.length) { for (const m of errors) console.error('エラー: ' + m); console.error(`\n${errors.length} 件のエラー。何も書き込んでいない。`); process.exit(1); }

// ---- 反映 ----
const merge = (e, src) => {
  for (const x of src.examples || []) if (!e.examples.includes(x)) e.examples.push(x);
  if (src.tone) e.tone = src.tone;
  for (const x of src.subs || []) if (!e.subs.includes(x)) e.subs.push(x);
  if (src.ja && !e.ja) e.ja = src.ja;
};
expr.items.push(...newItems);
for (const { e, it } of touched) { if (!e.days.includes(draft.day)) e.days.push(draft.day); merge(e, it); }
for (const b of draft.backfill || []) merge(byId.get(b.expr), b);

const file = dayFile(draft.day);
const dayDoc = { version: 1, day: draft.day, date: draft.date, scenes: draft.scenes, backfill: draft.backfill || [], handoff: draft.handoff };
index.days.push({ day: draft.day, date: draft.date, file, scenes: draft.scenes.map(s => ({ title: s.title, channel: s.channel, expr: s.items.map(i => ({ id: i.expr, review: i.review })) })) });
index.days.sort((a, b) => a.day - b.day);
index.latestDay = draft.day;
index.handoff = { day: draft.day, text: draft.handoff };

const summary = `Day ${draft.day}（${draft.date}）：新規 ${touched.filter(t => !t.it.review).length}・再 ${touched.filter(t => t.it.review).length}・例文補完 ${(draft.backfill || []).length}`;
if (dry) { console.log('[dry-run] 問題なし。' + summary); process.exit(0); }
writeJSON(join(DATA, file), dayDoc);
saveAll({ index, expr });
console.log('追加した。' + summary);
