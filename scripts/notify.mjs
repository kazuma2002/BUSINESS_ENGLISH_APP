// GitHub Actions から実行：最新の教材をWeb Pushで知らせる
//   環境変数 PUSH_CONFIG … アプリの「記録 → 通知」で表示される設定値（JSON。複数端末なら配列）
//   引数 test         … テスト通知を送る
import webpush from 'web-push';
import { join } from 'node:path';
import { DATA, readJSON } from './lib.mjs';

const raw = process.env.PUSH_CONFIG;
if (!raw) { console.log('PUSH_CONFIG が未設定のため送信しない'); process.exit(0); }
let configs;
try { configs = [JSON.parse(raw)].flat(); } catch (e) { console.error('PUSH_CONFIG がJSONとして読めない'); process.exit(1); }

const index = readJSON(join(DATA, 'index.json'));
const last = index.days.at(-1);
const short = t => t.replace(/（.*?）/g, '').trim();
const payload = process.argv[2] === 'test'
  ? { title: '通知のテスト', body: 'Daily Business English から通知が届くことを確認した。', tag: 'test' }
  : { title: `Day ${last.day} が届いた`, body: last.scenes.map(s => `${short(s.title)}［${s.channel}］`).join('\n'), tag: 'daily' };

let failed = 0;
for (const c of configs) {
  webpush.setVapidDetails(c.subject, c.vapidPublicKey, c.vapidPrivateKey);
  try {
    await webpush.sendNotification(c.subscription, JSON.stringify({ ...payload, url: c.url || './#today' }), { TTL: 12 * 60 * 60, urgency: 'normal' });
    console.log('送信した：' + payload.title);
  } catch (e) {
    failed++;
    console.error(`送信に失敗した（${e.statusCode || ''}）：${e.body || e.message}`);
    if (e.statusCode === 404 || e.statusCode === 410) console.error('購読が無効になっている。アプリで「通知を有効にする」を押し直し、PUSH_CONFIG を更新する。');
  }
}
process.exit(failed === configs.length ? 1 : 0);
