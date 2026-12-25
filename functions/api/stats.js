// 首頁數字卡：凱爺已抄樂譜 = 362 起跳 + 真實完成訂單數；
// 已服務歌手 = 69 起跳 + 真實首頁瀏覽次數（同一瀏覽階段只計一次，前端 sessionStorage 控制 count=1）。
import { json, ensureSchema } from '../_lib/platform.js';

export async function onRequestGet({ request, env }) {
  const db = env.DB;
  if (!db) return json({ scores: 362, singers: 69 });
  await ensureSchema(db);
  await db.prepare(`CREATE TABLE IF NOT EXISTS site_stats(k TEXT PRIMARY KEY, v INTEGER NOT NULL DEFAULT 0)`).run();
  const count = new URL(request.url).searchParams.get('count') === '1';
  if (count) {
    await db.prepare(`INSERT INTO site_stats(k,v) VALUES('views',1)
      ON CONFLICT(k) DO UPDATE SET v=v+1`).run();
  }
  const done = await db.prepare(`SELECT COUNT(*) AS c FROM orders WHERE status='completed'`).first();
  const views = await db.prepare(`SELECT v FROM site_stats WHERE k='views'`).first();
  return new Response(JSON.stringify({
    scores: 362 + (done?.c || 0),
    singers: 69 + (views?.v || 0),
  }), { headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
}
