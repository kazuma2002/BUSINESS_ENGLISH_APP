// データ操作の共通処理（Node 18+、外部ライブラリなし）
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const DATA = join(ROOT, 'data');
export const CHANNELS = ['Teams', 'Outlook', '会議'];

export function readJSON(p) { return JSON.parse(readFileSync(p, 'utf8')); }
export function writeJSON(p, obj) {
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, JSON.stringify(obj, null, 1) + '\n');
}
export function exists(p) { return existsSync(p); }

// フレームの照合キー：大文字小文字・括弧・記号の差を無視する
export function normKey(frame) {
  return String(frame)
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/[()]/g, ' ')
    .replace(/_{2,}/g, ' _ ')
    .replace(/[^a-z0-9_' ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function pad(n, w = 3) { return String(n).padStart(w, '0'); }
export function exprId(n) { return 'e' + pad(n, 4); }
export function dayFile(day) { return `days/day-${pad(day)}.json`; }

export function loadAll() {
  const index = readJSON(join(DATA, 'index.json'));
  const expr = readJSON(join(DATA, 'expressions.json'));
  return { index, expr };
}

export function saveAll({ index, expr }) {
  index.updated = new Date().toISOString();
  expr.updated = index.updated;
  writeJSON(join(DATA, 'index.json'), index);
  writeJSON(join(DATA, 'expressions.json'), expr);
}

export function buildKeyMap(items) {
  const m = new Map();
  for (const e of items) {
    m.set(normKey(e.frame), e);
    for (const a of e.aliases || []) m.set(normKey(a), e);
  }
  return m;
}

export function nextExprNumber(items) {
  return items.reduce((mx, e) => Math.max(mx, parseInt(e.id.slice(1), 10)), 0) + 1;
}
