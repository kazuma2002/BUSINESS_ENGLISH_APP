/* Daily Business English — PWA本体（ライブラリ・ビルド工程なし）
   ファイルを更新したら APP_VERSION と sw.js の VERSION を同じ値に上げる。 */
'use strict';
const APP_VERSION = '1.0.0';

/* ---------- 小道具 ---------- */
const $ = (s, el = document) => el.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const rich = s => esc(s).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/\n/g, '<br>');
const frameHtml = f => esc(f).replace(/_{3,}/g, '<span class="slot">___</span>');
const plain = s => String(s ?? '').replace(/\*\*/g, '').replace(/_{3,}/g, ' blank ').replace(/\s+/g, ' ').trim();
const chBadge = c => `<span class="ch ${c ? esc(c) : 'none'}">${esc(c || '—')}</span>`;
const pad = n => String(n).padStart(2, '0');
const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const today = () => ymd(new Date());
const addDays = (s, n) => { const d = new Date(s + 'T00:00:00'); d.setDate(d.getDate() + n); return ymd(d); };
const view = () => $('#view');
function toast(msg, ms = 2600) {
  const t = $('#toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toast.t); toast.t = setTimeout(() => { t.hidden = true; }, ms);
}

/* ---------- 保存（IndexedDB → 失敗時 localStorage） ---------- */
const DB = {
  db: null,
  open() {
    return new Promise(res => {
      try {
        const r = indexedDB.open('beapp', 1);
        r.onupgradeneeded = () => r.result.createObjectStore('kv');
        r.onsuccess = () => { this.db = r.result; res(); };
        r.onerror = () => res();
      } catch (e) { res(); }
    });
  },
  get(k) {
    return new Promise(res => {
      if (!this.db) { try { res(JSON.parse(localStorage.getItem('beapp:' + k))); } catch (e) { res(null); } return; }
      const q = this.db.transaction('kv').objectStore('kv').get(k);
      q.onsuccess = () => res(q.result ?? null); q.onerror = () => res(null);
    });
  },
  set(k, v) {
    return new Promise(res => {
      if (!this.db) { try { localStorage.setItem('beapp:' + k, JSON.stringify(v)); } catch (e) {} res(); return; }
      const tx = this.db.transaction('kv', 'readwrite'); tx.objectStore('kv').put(v, k);
      tx.oncomplete = () => res(); tx.onerror = () => res();
    });
  }
};

/* ---------- 状態 ---------- */
const S = {
  index: null, expr: null, byId: new Map(), dayDocs: new Map(),
  srs: {}, progress: {}, log: {},
  settings: { newPerDay: 10, rate: 0.95, voice: '' },
  ui: { revealed: {}, role: {}, lib: { q: '', ch: '', st: '', limit: 60 } },
  loadedAt: 0
};
const saveSrs = () => DB.set('srs', S.srs);
const saveProgress = () => DB.set('progress', S.progress);
const saveLog = () => DB.set('log', S.log);
const saveSettings = () => DB.set('settings', S.settings);
function logActivity(kind, n = 1) {
  const t = today(); const e = S.log[t] ||= { reviews: 0, scenes: 0, fresh: 0 };
  e[kind] = (e[kind] || 0) + n; saveLog();
}

async function fetchJSON(p) {
  const r = await fetch(p, { cache: 'no-cache' });
  if (!r.ok) throw new Error(p + ' ' + r.status);
  return r.json();
}
async function loadData() {
  const [index, expr] = await Promise.all([fetchJSON('data/index.json'), fetchJSON('data/expressions.json')]);
  S.index = index; S.expr = expr; S.byId = new Map(expr.items.map(e => [e.id, e]));
  S.loadedAt = Date.now();
}
async function getDay(entry) {
  if (S.dayDocs.has(entry.day)) return S.dayDocs.get(entry.day);
  const doc = await fetchJSON('data/' + entry.file);
  S.dayDocs.set(entry.day, doc); return doc;
}
const newDays = () => S.index.days.filter(d => d.file);

/* ---------- 読み上げ ---------- */
const TTS = {
  ok: 'speechSynthesis' in window,
  voices: [],
  token: 0,
  init() {
    if (!this.ok) return;
    const load = () => { this.voices = speechSynthesis.getVoices().filter(v => /^en[-_]/i.test(v.lang)); };
    load(); speechSynthesis.onvoiceschanged = load;
  },
  pick(alt) {
    const pref = this.voices.find(v => v.name === S.settings.voice);
    const us = this.voices.filter(v => /en[-_]US/i.test(v.lang));
    const list = us.length ? us : this.voices;
    if (!alt) return pref || list[0] || null;
    return list.find(v => v !== (pref || list[0])) || pref || list[0] || null;
  },
  speak(text, alt = false) {
    if (!this.ok) { toast('この端末では読み上げを使えない'); return Promise.resolve(); }
    return new Promise(res => {
      const u = new SpeechSynthesisUtterance(plain(text));
      const v = this.pick(alt); if (v) u.voice = v;
      u.lang = v?.lang || 'en-US'; u.rate = S.settings.rate; u.pitch = alt ? 0.9 : 1.05;
      u.onend = u.onerror = () => res();
      speechSynthesis.speak(u);
    });
  },
  stop() { this.token++; if (this.ok) speechSynthesis.cancel(); }
};

/* ---------- 間隔反復 ---------- */
// ○＝言えた／△＝あいまい／×＝言えなかった
function schedule(st, g) {
  const s = { reps: 0, interval: 0, ease: 2.3, lapses: 0, ...st };
  if (g === 'x') { s.reps = 0; s.interval = 0; s.lapses++; s.ease = Math.max(1.3, s.ease - 0.2); }
  else if (g === 'm') { s.interval = s.reps === 0 ? 1 : Math.max(1, Math.round(s.interval * 1.2)); s.ease = Math.max(1.3, s.ease - 0.15); s.reps++; }
  else { s.interval = s.reps === 0 ? 1 : s.reps === 1 ? 3 : Math.round(Math.max(s.interval, 1) * s.ease); s.ease = Math.min(2.8, s.ease + 0.05); s.reps++; }
  s.due = addDays(today(), s.interval); s.last = today();
  return s;
}
const preview = (st, g) => { const n = schedule(st || {}, g).interval; return n === 0 ? '今日もう一度' : `${n}日後`; };
function level(id) {
  const s = S.srs[id];
  if (!s) return 'new';
  return s.interval >= 21 ? 'known' : 'learn';
}
const LV = { new: '未学習', learn: '学習中', known: '定着' };
function enroll(id, due = addDays(today(), 1)) {
  if (!S.srs[id]) S.srs[id] = { reps: 0, interval: 0, ease: 2.3, lapses: 0, due, added: today() };
}
function dueIds() {
  const t = today();
  return Object.entries(S.srs).filter(([id, s]) => s.due <= t && S.byId.has(id)).sort((a, b) => a[1].due.localeCompare(b[1].due)).map(([id]) => id);
}
function freshIds() {
  const used = S.log[today()]?.fresh || 0;
  const n = Math.max(0, (S.settings.newPerDay | 0) - used);
  return S.expr.items.filter(e => !S.srs[e.id]).sort((a, b) => a.firstDay - b.firstDay || a.id.localeCompare(b.id)).slice(0, n).map(e => e.id);
}
function updateBadge() {
  if (!S.expr) return;
  const n = dueIds().length;
  const b = $('#dueBadge'); b.textContent = n; b.hidden = !n;
  if ('setAppBadge' in navigator) (n ? navigator.setAppBadge(n) : navigator.clearAppBadge()).catch(() => {});
}

/* ---------- 共通パーツ ---------- */
function examplesHtml(list) {
  if (!list?.length) return '<p class="muted small">例文は今後の教材で追加される。</p>';
  const tags = ['チャット・口頭', 'メール'];
  return `<ul class="ex">${list.map((x, i) => `<li><span class="tag">${tags[i] || '例'}</span>${esc(x)} <button class="iconbtn" data-act="say" data-text="${esc(x)}" aria-label="読み上げ">▶</button></li>`).join('')}</ul>`;
}
const chipsHtml = subs => subs?.length ? `<div class="chips">${subs.map(s => `<span class="chip">${esc(s)}</span>`).join('')}</div>` : '';
function fixHtml(e) {
  return `<details class="mine"><summary>自分で英文を作って添削を頼む</summary>
    <textarea id="fix-${e.id}" placeholder="このフレームを使って、自分の業務の英文を書く"></textarea>
    <div class="row"><button class="btn" data-act="copyfix" data-id="${e.id}">コピーしてClaudeに送る</button>
    <a class="btn" href="https://claude.ai/new" target="_blank" rel="noopener">Claudeを開く</a></div></details>`;
}

/* ---------- 今日／日別 ---------- */
async function viewToday() {
  const list = newDays();
  if (!list.length) return viewWelcome();
  return viewDay(list[list.length - 1].day, true);
}

function viewWelcome() {
  const due = dueIds().length, fresh = freshIds().length;
  view().innerHTML = `
    <section class="card">
      <h2>新しい形式の教材は今夜から届く</h2>
      <p>毎晩19時ごろに、その日の3場面（クイズ → 会話 → 答え合わせ）がここに追加される。通知を有効にしておくと、届いたときに知らせる。</p>
      <p class="muted">Day 1〜${S.index.latestDay} の ${S.expr.items.length} 表現は取り込み済みで、復習と表現集で使える。</p>
      <a class="primary block" href="#review" style="text-align:center;text-decoration:none">復習を始める（${due + fresh}問）</a>
      <a class="btn block" href="#stats" style="text-align:center;text-decoration:none">通知を設定する</a>
    </section>`;
}

async function viewDay(n, isToday = false) {
  n = +n;
  const entry = S.index.days.find(d => d.day === n);
  if (!entry) { view().innerHTML = `<p class="card">Day ${n} は見つからない。<a href="#days">日別一覧へ</a></p>`; return; }
  if (!entry.file) return viewLegacyDay(entry);
  view().innerHTML = '<p class="loading">読み込み中…</p>';
  let doc;
  try { doc = await getDay(entry); } catch (e) { view().innerHTML = '<p class="card">この日の教材を読み込めなかった。通信状態を確認する。</p>'; return; }
  const prog = S.progress[n] || { done: [] };
  const nd = newDays(); const pos = nd.findIndex(d => d.day === n);
  const prev = nd[pos - 1], next = nd[pos + 1];
  const pct = Math.round(prog.done.length / doc.scenes.length * 100);
  view().innerHTML = `
    <div class="dayhead">
      <div class="spread"><span class="d">Day ${n}</span><span class="muted">${esc(doc.date)}${isToday && pos === nd.length - 1 ? '・最新' : ''}</span></div>
      <div class="progress"><i style="width:${pct}%"></i></div>
      <div class="spread small" style="margin-top:6px">
        ${prev ? `<a href="#day/${prev.day}">← Day ${prev.day}</a>` : '<span></span>'}
        <a href="#days">日別一覧</a>
        ${next ? `<a href="#day/${next.day}">Day ${next.day} →</a>` : '<span></span>'}
      </div>
    </div>
    ${doc.scenes.map((s, si) => sceneHtml(doc, s, si, prog)).join('')}
    ${prog.done.length === doc.scenes.length ? `<section class="card note">今日の3場面が完了した。各会話を2回音読する。2回目は「ロールプレイ」で自分の役のセリフを隠して言ってみる。</section>` : ''}`;
}

function sceneHtml(doc, s, si, prog) {
  const key = doc.day + '-' + si;
  const done = prog.done.includes(si);
  const open = done || S.ui.revealed[key];
  return `<section class="card scene" id="sc-${si}">
    <div class="spread"><div>${chBadge(s.channel)}${done ? '<span class="done-mark">✓ 完了</span>' : ''}</div><span class="muted small">場面 ${si + 1}/3</span></div>
    <h2 style="margin-top:6px">${esc(s.title)}</h2>
    <p class="setting">${esc(s.setting)}</p>
    <div class="quiz"><p class="hint">声に出して英語で言ってから、下の会話を読む。答えは会話の中にある。</p>
      <ol>${s.items.map(it => `<li>${esc(it.ja)}${it.review ? '<span class="re">【再】</span>' : ''}</li>`).join('')}</ol></div>
    ${open ? dialogueHtml(doc, s, si) + memosHtml(s, si, doc, done) : `<button class="primary block" data-act="reveal" data-key="${key}">会話を見る</button>`}
  </section>`;
}

function dialogueHtml(doc, s, si) {
  const key = doc.day + '-' + si; const role = S.ui.role[key];
  const d = s.dialogue; const me = d.learner;
  const tools = `<div class="dlg-tools">
      <button class="btn" data-act="play" data-key="${key}">▶ 通しで聞く</button>
      <button class="btn ${role ? 'on' : ''}" data-act="role" data-key="${key}">ロールプレイ${role ? '中' : ''}</button>
    </div>`;
  let body;
  if (d.kind === 'mail') {
    body = d.mails.map((m, mi) => `<div class="mail ${m.from === me ? 'me' : ''}" data-act="line" data-key="${key}" data-li="${mi}">
      <div class="mh"><b>From:</b> ${esc(m.from)}<br><b>To:</b> ${esc(m.to)}<br><b>Subject:</b> ${esc(m.subject)}</div>
      <div class="mb">${rich(m.body)}</div></div>`).join('');
  } else {
    body = d.lines.map((l, li) => `<div class="ln ${l.who === me ? 'me' : ''}" data-act="line" data-key="${key}" data-li="${li}">
      <span class="who">${esc(l.who)}</span><div class="bub">${rich(l.text)}</div></div>`).join('');
  }
  return `<div class="dlg ${role ? 'role' : ''}" id="dlg-${key}">${tools}${role ? `<p class="muted small">あなたは <b>${esc(me)}</b> 役。自分の番で英語を言ってから、タップして答えを見る。</p>` : ''}${body}</div>`;
}

function memosHtml(s, si, doc, done) {
  return `<h3>答え合わせ＋表現メモ</h3>${s.items.map((it, i) => {
    const e = S.byId.get(it.expr) || { id: it.expr, frame: it.frame };
    return `<div class="memo">
      <div class="mq">${i + 1}. ${esc(it.ja)}${it.review ? '<span class="re">【再】</span>' : ''}</div>
      <div class="frame">${frameHtml(it.frame)} <button class="iconbtn" data-act="say" data-text="${esc(it.frame)}" aria-label="読み上げ">▶</button></div>
      <div class="tone">${esc(it.tone)}</div>
      ${examplesHtml(it.examples)}
      ${chipsHtml(it.subs)}
      <div class="row small"><a href="#expr/${esc(e.id)}">表現の詳細</a><span class="lv ${level(e.id)}">${LV[level(e.id)]}</span></div>
      ${fixHtml(e)}
    </div>`;
  }).join('')}
  ${done ? '' : `<button class="primary block" data-act="done" data-day="${doc.day}" data-si="${si}">この場面を完了（3表現を復習に入れる）</button>`}`;
}

function viewLegacyDay(entry) {
  view().innerHTML = `<div class="dayhead"><div class="spread"><span class="d">Day ${entry.day}</span><span class="muted">${esc(entry.date)}</span></div>
    <p class="muted small">旧形式の日。会話と例文は残っていないため、表現の一覧のみ表示する。<a href="#days">日別一覧へ</a></p></div>
    ${entry.scenes.map(s => `<section class="card">${chBadge(s.channel)}<h2 style="margin-top:6px">${esc(s.title)}</h2>
      <ul class="list">${s.expr.map(r => { const e = S.byId.get(r.id); return `<li><a href="#expr/${e.id}"><span class="f">${frameHtml(e.frame)}</span>${r.review ? '<span class="re">【再】</span>' : ''}<div class="muted small">${esc(e.ja)}</div></a></li>`; }).join('')}</ul></section>`).join('')}`;
}

function viewDays() {
  const days = [...S.index.days].reverse();
  view().innerHTML = `<h2 class="dayhead">日別一覧</h2><section class="card"><ul class="list">${days.map(d => `<li><a href="#day/${d.day}">
    <div class="spread"><span class="f">Day ${d.day}</span><span class="muted small">${esc(d.date)}${S.progress[d.day]?.done?.length === 3 ? ' ✓' : ''}${d.file ? '' : '・旧形式'}</span></div>
    <div class="muted small">${d.scenes.map(s => esc(s.title.replace(/（.*$/, ''))).join(' / ')}</div></a></li>`).join('')}</ul></section>`;
}

async function playDialogue(key) {
  const [day, si] = key.split('-').map(Number);
  const doc = S.dayDocs.get(day); const s = doc.scenes[si]; const d = s.dialogue;
  const root = $('#dlg-' + key);
  if (TTS.playing === key) { TTS.stop(); TTS.playing = null; root.querySelectorAll('.speaking,.turn').forEach(x => x.classList.remove('speaking', 'turn')); return; }
  TTS.stop(); const my = TTS.token; TTS.playing = key;
  const items = d.kind === 'mail' ? d.mails.map(m => ({ who: m.from, text: m.body })) : d.lines;
  const role = S.ui.role[key];
  for (let i = 0; i < items.length; i++) {
    if (TTS.token !== my) return;
    const el = root.querySelector(`[data-li="${i}"]`);
    const isMe = items[i].who === d.learner;
    if (role && isMe && !el.classList.contains('shown')) {
      el.classList.add('turn'); el.scrollIntoView({ block: 'center', behavior: 'smooth' });
      await new Promise(res => { el.addEventListener('click', res, { once: true }); });
      el.classList.remove('turn');
      if (TTS.token !== my) return;
      continue;
    }
    el.classList.add('speaking');
    await TTS.speak(items[i].text, !isMe);
    el.classList.remove('speaking');
  }
  if (TTS.token === my) TTS.playing = null;
}

/* ---------- 復習 ---------- */
const R = { queue: [], i: 0, shown: false, tally: { o: 0, m: 0, x: 0 }, extra: false };
function startReview(extra = false) {
  if (extra) {
    const pool = S.expr.items.map(e => e.id).sort(() => Math.random() - 0.5).slice(0, 10);
    Object.assign(R, { queue: pool, i: 0, shown: false, tally: { o: 0, m: 0, x: 0 }, extra: true });
  } else {
    Object.assign(R, { queue: [...dueIds(), ...freshIds()], i: 0, shown: false, tally: { o: 0, m: 0, x: 0 }, extra: false });
  }
}
function viewReview() {
  if (!R.queue.length || R.i >= R.queue.length && !R.tally.o && !R.tally.m && !R.tally.x) startReview(R.extra);
  if (R.i >= R.queue.length) {
    const sum = R.tally.o + R.tally.m + R.tally.x;
    view().innerHTML = `<section class="card">
      <h2>${sum ? '復習が完了した' : '今日の復習はない'}</h2>
      ${sum ? `<p>○ ${R.tally.o}・△ ${R.tally.m}・× ${R.tally.x}</p>` : '<p class="muted">新しい表現は「今日」の場面を完了すると復習に入る。</p>'}
      <p class="muted small">明日の予定：${Object.values(S.srs).filter(s => s.due === addDays(today(), 1)).length}問</p>
      <button class="btn block" data-act="extra">おかわり（ランダム10問）</button>
    </section>`;
    return;
  }
  const id = R.queue[R.i]; const e = S.byId.get(id); const st = S.srs[id];
  const remain = R.queue.length - R.i;
  view().innerHTML = `
    <div class="spread counter"><span>${R.extra ? 'おかわり' : '復習'}：残り ${remain}問</span><span>○${R.tally.o} △${R.tally.m} ×${R.tally.x}</span></div>
    <section class="card rv" style="margin-top:8px">
      <div class="small">${chBadge(e.channel)}<span class="muted">${esc(e.scene)}</span>${st ? '' : '<span class="lv new">はじめて</span>'}</div>
      <p class="ask">この場面でこう言いたい：</p>
      <p class="ja">${esc(e.ja)}</p>
      ${R.shown ? `
        <div class="frame">${frameHtml(e.frame)} <button class="iconbtn" data-act="say" data-text="${esc(e.frame)}" aria-label="読み上げ">▶</button></div>
        ${e.tone ? `<div class="tone">${esc(e.tone)}</div>` : ''}
        ${examplesHtml(e.examples)}
        ${chipsHtml(e.subs)}
        <div class="grades">
          <button class="g-x" data-act="grade" data-g="x">× 言えない<small>${preview(st, 'x')}</small></button>
          <button class="g-m" data-act="grade" data-g="m">△ あいまい<small>${preview(st, 'm')}</small></button>
          <button class="g-o" data-act="grade" data-g="o">○ 言えた<small>${preview(st, 'o')}</small></button>
        </div>` : `<p class="muted small">声に出して英語で言ってから答えを見る。</p><button class="primary block" data-act="show">答えを見る</button>`}
    </section>`;
}
function grade(g) {
  const id = R.queue[R.i];
  const wasNew = !S.srs[id];
  S.srs[id] = schedule(S.srs[id], g);
  if (wasNew && !R.extra) logActivity('fresh');
  logActivity('reviews');
  R.tally[g]++;
  if (g === 'x') R.queue.push(id);
  R.i++; R.shown = false;
  saveSrs(); updateBadge(); viewReview();
}

/* ---------- 表現集 ---------- */
function viewLibrary() {
  const f = S.ui.lib; const q = f.q.trim().toLowerCase();
  let items = S.expr.items.filter(e =>
    (!f.ch || e.channel === f.ch) &&
    (!f.st || (f.st === 'ex' ? e.examples?.length : level(e.id) === f.st)) &&
    (!q || (e.frame + ' ' + e.ja + ' ' + e.scene).toLowerCase().includes(q)));
  items = items.sort((a, b) => b.firstDay - a.firstDay || b.id.localeCompare(a.id));
  const shown = items.slice(0, f.limit);
  const seg = (k, v, label) => `<button class="${f[k] === v ? 'on' : ''}" data-act="filter" data-k="${k}" data-v="${v}">${label}</button>`;
  view().innerHTML = `
    <div class="filters"><input type="search" id="libq" placeholder="英語・日本語・場面で検索" value="${esc(f.q)}"><a class="btn" href="#days">日別</a></div>
    <div class="seg">${seg('ch', '', 'すべて')}${seg('ch', 'Teams', 'Teams')}${seg('ch', 'Outlook', 'Outlook')}${seg('ch', '会議', '会議')}</div>
    <div class="seg">${seg('st', '', '全状態')}${seg('st', 'new', '未学習')}${seg('st', 'learn', '学習中')}${seg('st', 'known', '定着')}${seg('st', 'ex', '例文あり')}</div>
    <p class="muted small">${items.length}件</p>
    <section class="card" style="padding:0"><ul class="list">${shown.map(e => `<li><a href="#expr/${e.id}">
      <span class="f">${frameHtml(e.frame)}</span><span class="lv ${level(e.id)}">${LV[level(e.id)]}</span>
      <div class="muted small">${esc(e.ja)}</div></a></li>`).join('') || '<li><a>該当なし</a></li>'}</ul></section>
    ${items.length > shown.length ? '<button class="btn block" data-act="more">もっと見る</button>' : ''}`;
  const inp = $('#libq');
  inp.addEventListener('input', () => { f.q = inp.value; f.limit = 60; clearTimeout(viewLibrary.t); viewLibrary.t = setTimeout(() => { viewLibrary(); const i = $('#libq'); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }, 250); });
}

function viewExpr(id) {
  const e = S.byId.get(id);
  if (!e) { view().innerHTML = '<p class="card">表現が見つからない。</p>'; return; }
  const st = S.srs[id];
  const days = e.days.map(n => { const d = S.index.days.find(x => x.day === n); return `<a href="#day/${n}">Day ${n}</a>${d?.file ? '' : ''}`; }).join('・');
  view().innerHTML = `<section class="card">
    <div class="small">${chBadge(e.channel)}<span class="muted">${esc(e.scene)}</span></div>
    <div class="frame" style="margin-top:8px;font-size:1.15rem">${frameHtml(e.frame)} <button class="iconbtn" data-act="say" data-text="${esc(e.frame)}">▶</button></div>
    <p style="margin:2px 0 8px">${esc(e.ja)}</p>
    ${e.tone ? `<div class="tone">${esc(e.tone)}</div>` : ''}
    ${examplesHtml(e.examples)}
    ${chipsHtml(e.subs)}
    <p class="muted small">出題：${days}（${e.days.length}回）<br>状態：${LV[level(id)]}${st ? `・次回 ${st.due}・間隔 ${st.interval}日` : ''}</p>
    ${fixHtml(e)}
    <button class="btn block" data-act="duenow" data-id="${e.id}">今日の復習に入れる</button>
    <button class="btn block" onclick="history.back()">戻る</button>
  </section>`;
}

/* ---------- 記録・設定 ---------- */
function streak() {
  let d = today(), n = 0;
  const active = k => { const e = S.log[k]; return e && (e.reviews || e.scenes); };
  if (!active(d)) d = addDays(d, -1);
  while (active(d)) { n++; d = addDays(d, -1); }
  return n;
}
async function viewStats() {
  const lv = { new: 0, learn: 0, known: 0 };
  for (const e of S.expr.items) lv[level(e.id)]++;
  const heat = [];
  for (let i = 13; i >= 0; i--) {
    const k = addDays(today(), -i); const e = S.log[k];
    const v = e ? (e.reviews || 0) + (e.scenes || 0) * 3 : 0;
    heat.push(`<i class="${v >= 30 ? 'l3' : v >= 10 ? 'l2' : v > 0 ? 'l1' : ''}" title="${k}：${v}"></i>`);
  }
  const t = S.log[today()] || {};
  const voices = TTS.voices.map(v => `<option value="${esc(v.name)}" ${v.name === S.settings.voice ? 'selected' : ''}>${esc(v.name)}（${esc(v.lang)}）</option>`).join('');
  const push = await pushStatus();
  view().innerHTML = `
    <section class="card">
      <div class="stats">
        <div class="stat"><b>${streak()}</b><span>連続日数</span></div>
        <div class="stat"><b>${t.reviews || 0}</b><span>今日の復習</span></div>
        <div class="stat"><b>${dueIds().length}</b><span>今日の残り</span></div>
        <div class="stat"><b>${lv.known}</b><span>定着</span></div>
        <div class="stat"><b>${lv.learn}</b><span>学習中</span></div>
        <div class="stat"><b>${lv.new}</b><span>未学習</span></div>
      </div>
      <div class="heat" aria-label="直近14日の学習量">${heat.join('')}</div>
      <p class="muted small" style="margin:6px 0 0">直近14日。濃いほど学習量が多い。「定着」は復習の間隔が21日以上になった表現。</p>
    </section>

    <section class="card">
      <h2>通知</h2>
      <p class="small">${push.text}</p>
      <button class="primary block" data-act="pushon">${push.subscribed ? '通知の設定値をもう一度表示する' : '通知を有効にする'}</button>
      <div id="pushcfg"></div>
      <button class="btn block" data-act="pushtest">この端末で表示テスト</button>
    </section>

    <section class="card">
      <h2>設定</h2>
      <div class="field"><label for="npd">1日に復習へ加える過去表現の数（Day 1〜87の取り込み分）</label>
        <input type="number" id="npd" min="0" max="50" value="${S.settings.newPerDay}"></div>
      <div class="field"><label for="rate">読み上げ速度：<span id="ratev">${S.settings.rate}</span></label>
        <input type="range" id="rate" min="0.6" max="1.2" step="0.05" value="${S.settings.rate}" style="width:100%"></div>
      <div class="field"><label for="voice">読み上げの声</label>
        <select id="voice"><option value="">自動</option>${voices}</select></div>
      <button class="btn" data-act="say" data-text="Just a quick note to confirm the agenda for tomorrow.">▶ 試しに聞く</button>
    </section>

    <section class="card">
      <h2>データ</h2>
      <p class="muted small">学習記録はこの端末のブラウザ内にだけ保存される。機種変更の前に書き出しておく。</p>
      <div class="row"><button class="btn" data-act="export">記録を書き出す</button>
      <label class="btn">記録を読み込む<input type="file" id="importf" accept="application/json" hidden></label>
      <button class="btn" data-act="refresh">教材を再取得</button></div>
      <p class="muted small">版 ${APP_VERSION}・教材 Day ${S.index.latestDay}・${S.expr.items.length}表現（例文あり ${S.expr.items.filter(e => e.examples?.length).length}）</p>
    </section>`;
  $('#npd').addEventListener('change', ev => { S.settings.newPerDay = Math.max(0, Math.min(50, +ev.target.value || 0)); saveSettings(); R.queue = []; toast('保存した'); });
  $('#rate').addEventListener('input', ev => { S.settings.rate = +ev.target.value; $('#ratev').textContent = S.settings.rate; saveSettings(); });
  $('#voice').addEventListener('change', ev => { S.settings.voice = ev.target.value; saveSettings(); });
  $('#importf').addEventListener('change', importBackup);
}

async function exportBackup() {
  const data = { app: 'beapp', version: 1, exported: new Date().toISOString(), srs: S.srs, progress: S.progress, log: S.log, settings: S.settings };
  const blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `business-english-backup-${today()}.json`; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
async function importBackup(ev) {
  const f = ev.target.files[0]; if (!f) return;
  try {
    const d = JSON.parse(await f.text());
    if (d.app !== 'beapp') throw new Error('形式が違う');
    S.srs = d.srs || {}; S.progress = d.progress || {}; S.log = d.log || {}; S.settings = { ...S.settings, ...(d.settings || {}) };
    await Promise.all([saveSrs(), saveProgress(), saveLog(), saveSettings()]);
    toast('読み込んだ'); updateBadge(); route();
  } catch (e) { toast('読み込めなかった：' + e.message); }
}

/* ---------- 通知（Web Push） ---------- */
const b64u = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromB64u = s => { const b = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)); return Uint8Array.from(b, c => c.charCodeAt(0)); };
async function genVapid() {
  const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const raw = await crypto.subtle.exportKey('raw', kp.publicKey);
  const jwk = await crypto.subtle.exportKey('jwk', kp.privateKey);
  return { publicKey: b64u(raw), privateKey: jwk.d };
}
async function pushStatus() {
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return { text: 'この環境では通知を使えない。スマホのホーム画面に追加したアプリから開く。', subscribed: false };
  const reg = await navigator.serviceWorker.getRegistration();
  const sub = reg && await reg.pushManager.getSubscription();
  const perm = Notification.permission;
  if (perm === 'denied') return { text: '通知がブロックされている。端末の設定でこのアプリの通知を許可する。', subscribed: false };
  if (sub) return { text: 'この端末は通知を受け取る準備ができている。GitHubに設定値を登録済みなら、教材が届いたときに通知が来る。', subscribed: true };
  return { text: '教材が届いたとき（毎晩19時ごろ）にスマホへ通知する。最初に1回だけ、下のボタンで出る設定値をGitHubに登録する。', subscribed: false };
}
async function enablePush() {
  try {
    if (!('PushManager' in window)) { toast('この環境では通知を使えない'); return; }
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') { toast('通知が許可されなかった'); return; }
    let keys = await DB.get('vapid');
    if (!keys) { keys = await genVapid(); await DB.set('vapid', keys); }
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (sub && sub.options?.applicationServerKey && b64u(sub.options.applicationServerKey) !== keys.publicKey) { await sub.unsubscribe(); sub = null; }
    if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: fromB64u(keys.publicKey) });
    const base = location.origin + location.pathname.replace(/index\.html$/, '');
    const cfg = { subject: base, url: base + '#today', vapidPublicKey: keys.publicKey, vapidPrivateKey: keys.privateKey, subscription: sub.toJSON() };
    const json = JSON.stringify(cfg);
    $('#pushcfg').innerHTML = `
      <ol class="steps">
        <li>下の「設定値をコピー」を押す。</li>
        <li>GitHubで <code>BUSINESS_ENGLISH_APP</code> を開き、Settings → Secrets and variables → Actions → New repository secret を選ぶ。</li>
        <li>Name に <code>PUSH_CONFIG</code>、Secret にコピーした値を貼って保存する（既にあれば Update する）。</li>
        <li>Actions → Notify → Run workflow を押すと、テスト通知が届く。</li>
      </ol>
      <textarea readonly id="cfgtext">${esc(json)}</textarea>
      <button class="primary block" data-act="copycfg">設定値をコピー</button>
      <p class="muted small">この値には通知を送るための秘密鍵が含まれる。GitHubのSecrets以外には貼らない。</p>`;
  } catch (e) { toast('通知を設定できなかった：' + e.message, 4000); }
}
async function pushTest() {
  if (!('Notification' in window)) { toast('この環境では通知を使えない'); return; }
  if (Notification.permission !== 'granted' && await Notification.requestPermission() !== 'granted') { toast('通知が許可されていない'); return; }
  const reg = await navigator.serviceWorker.ready;
  reg.showNotification('Daily Business English', { body: '表示テスト。教材が届くとこの形で知らせる。', icon: 'icons/icon-192.png', badge: 'icons/badge-96.png', tag: 'test', data: { url: './#today' } });
}

/* ---------- 画面操作 ---------- */
async function copyText(text, msg) {
  try { await navigator.clipboard.writeText(text); toast(msg); }
  catch (e) { const t = document.createElement('textarea'); t.value = text; document.body.appendChild(t); t.select(); document.execCommand('copy'); t.remove(); toast(msg); }
}
document.addEventListener('click', async ev => {
  const el = ev.target.closest('[data-act]'); if (!el) return;
  const a = el.dataset.act;
  if (a === 'reveal') { S.ui.revealed[el.dataset.key] = true; const y = scrollY; await route(); scrollTo(0, y); }
  else if (a === 'role') { TTS.stop(); TTS.playing = null; S.ui.role[el.dataset.key] = !S.ui.role[el.dataset.key]; const y = scrollY; await route(); scrollTo(0, y); }
  else if (a === 'play') playDialogue(el.dataset.key);
  else if (a === 'line') {
    if (el.closest('.role') && el.classList.contains('me') && !el.classList.contains('shown')) { el.classList.add('shown'); return; }
    if (TTS.playing) return;
    const [day, si] = el.dataset.key.split('-').map(Number); const d = S.dayDocs.get(day).scenes[si].dialogue;
    const item = d.kind === 'mail' ? { who: d.mails[el.dataset.li].from, text: d.mails[el.dataset.li].body } : d.lines[el.dataset.li];
    TTS.stop(); el.classList.add('speaking'); await TTS.speak(item.text, item.who !== d.learner); el.classList.remove('speaking');
  }
  else if (a === 'say') { ev.stopPropagation(); TTS.stop(); TTS.speak(el.dataset.text); }
  else if (a === 'done') {
    const day = +el.dataset.day, si = +el.dataset.si;
    const doc = S.dayDocs.get(day); const p = S.progress[day] ||= { done: [] };
    if (!p.done.includes(si)) {
      p.done.push(si);
      for (const it of doc.scenes[si].items) enroll(it.expr);
      logActivity('scenes'); saveProgress(); saveSrs(); updateBadge();
      toast(p.done.length === doc.scenes.length ? '3場面完了。明日から復習に出る' : '完了。明日から復習に出る');
    }
    const y = scrollY; await route(); scrollTo(0, y);
  }
  else if (a === 'show') { R.shown = true; viewReview(); }
  else if (a === 'grade') grade(el.dataset.g);
  else if (a === 'extra') { startReview(true); viewReview(); }
  else if (a === 'filter') { S.ui.lib[el.dataset.k] = el.dataset.v; S.ui.lib.limit = 60; viewLibrary(); }
  else if (a === 'more') { S.ui.lib.limit += 60; viewLibrary(); }
  else if (a === 'duenow') { const id = el.dataset.id; if (S.srs[id]) S.srs[id].due = today(); else enroll(id, today()); saveSrs(); updateBadge(); R.queue = []; toast('今日の復習に入れた'); }
  else if (a === 'copyfix') {
    const e = S.byId.get(el.dataset.id); const txt = $('#fix-' + e.id).value.trim();
    if (!txt) { toast('先に英文を書く'); return; }
    copyText(`ビジネス英語の練習で作った英文を添削してほしい。○（そのまま使える）／△（通じるがより自然な型がある）／×（不自然・誤り）で判定し、修正案と理由を1〜2行で示す。\n\n場面：${e.scene}（${e.channel || '—'}）\nフレーム：${e.frame}\n英文：\n${txt}`, 'コピーした。Claudeに貼り付けて送る');
  }
  else if (a === 'pushon') enablePush();
  else if (a === 'copycfg') copyText($('#cfgtext').value, '設定値をコピーした');
  else if (a === 'pushtest') pushTest();
  else if (a === 'export') exportBackup();
  else if (a === 'refresh') { try { await loadData(); S.dayDocs.clear(); updateBadge(); toast(`教材を更新した（最新 Day ${S.index.latestDay}）`); route(); } catch (e) { toast('取得できなかった'); } }
});

/* ---------- ルーティング ---------- */
const ROUTES = { today: viewToday, day: viewDay, days: viewDays, review: viewReview, library: viewLibrary, expr: viewExpr, stats: viewStats };
const TAB_OF = { today: 'today', day: 'today', days: 'library', review: 'review', library: 'library', expr: 'library', stats: 'stats' };
async function route() {
  const [name, arg] = (location.hash.slice(1) || 'today').split('/');
  const fn = ROUTES[name] || viewToday;
  document.querySelectorAll('.tabs a').forEach(a => a.classList.toggle('on', a.dataset.tab === (TAB_OF[name] || 'today')));
  if (name !== 'review' && R.i >= R.queue.length) R.queue = [];
  await fn(arg);
}
window.addEventListener('hashchange', () => { TTS.stop(); TTS.playing = null; route().then(() => scrollTo(0, 0)); });

/* ---------- 起動 ---------- */
function setupSW() {
  if (!('serviceWorker' in navigator)) return;
  let reloading = false;
  navigator.serviceWorker.register('sw.js').then(reg => {
    const show = () => { $('#update').hidden = false; $('#updateBtn').onclick = () => { reloading = true; reg.waiting?.postMessage('SKIP_WAITING'); }; };
    if (reg.waiting && navigator.serviceWorker.controller) show();
    reg.addEventListener('updatefound', () => {
      const w = reg.installing;
      w?.addEventListener('statechange', () => { if (w.state === 'installed' && navigator.serviceWorker.controller) show(); });
    });
    setInterval(() => reg.update().catch(() => {}), 60 * 60 * 1000);
  });
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (reloading) location.reload(); });
}
function setupNet() {
  const upd = () => { $('#net').hidden = navigator.onLine; };
  addEventListener('online', upd); addEventListener('offline', upd); upd();
}
async function boot() {
  setupSW(); setupNet(); TTS.init();
  await DB.open();
  const [srs, progress, log, settings] = await Promise.all(['srs', 'progress', 'log', 'settings'].map(k => DB.get(k)));
  S.srs = srs || {}; S.progress = progress || {}; S.log = log || {}; S.settings = { ...S.settings, ...(settings || {}) };
  try { await loadData(); }
  catch (e) { view().innerHTML = '<p class="card">教材を読み込めなかった。一度オンラインで開く。</p>'; return; }
  updateBadge();
  await route();
  // 直近の教材を先読みしてオフラインでも開けるようにする
  for (const d of newDays().slice(-7)) getDay(d).catch(() => {});
  document.addEventListener('visibilitychange', async () => {
    if (document.visibilityState !== 'visible' || Date.now() - S.loadedAt < 10 * 60 * 1000) return;
    const before = S.index.latestDay;
    try { await loadData(); } catch (e) { return; }
    updateBadge();
    if (S.index.latestDay !== before) { toast(`Day ${S.index.latestDay} が届いた`); if ((location.hash || '#today').startsWith('#today')) route(); }
  });
}
boot();
