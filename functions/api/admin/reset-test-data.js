// 一次性全站重置（2026-12-25 Ting-Yi 明令：兩個帳號與全部紀錄刪光，
// 網站回到全新狀態，他要重新註冊模擬客人體驗）。執行完即移除，絕不常駐。
// GET：回報目前數字（管理員 session）。
// POST {confirm:"WIPE_ALL_DATA"}：清空 users / orders / order_files /
//   point_ledger / stripe_events / sessions / passkeys / codes /
//   auth_challenges / rate_hits / monthly_usage / site_stats。
// 保留：資料表結構本身。R2 檔案物件成孤兒（無紀錄指向、無法存取）。
import { json, ensureSchema, authorizeAdmin } from '../../_lib/platform.js';

async function snapshot(db) {
  const q = async (sql) => (await db.prepare(sql).first())?.c || 0;
  await db.prepare(
    `CREATE TABLE IF NOT EXISTS site_stats(k TEXT PRIMARY KEY, v INTEGER NOT NULL DEFAULT 0)`).run();
  const views = await db.prepare(`SELECT v FROM site_stats WHERE k='views'`).first();
  return {
    users: await q(`SELECT COUNT(*) AS c FROM users`),
    orders: await q(`SELECT COUNT(*) AS c FROM orders`),
    orderFiles: await q(`SELECT COUNT(*) AS c FROM order_files`),
    ledgerRows: await q(`SELECT COUNT(*) AS c FROM point_ledger`),
    views: views?.v || 0,
  };
}

export async function onRequestGet({ request, env }) {
  if (!env.DB) return json({ ok: false, error: 'not_configured' }, 503);
  await ensureSchema(env.DB);
  const denied = await authorizeAdmin(request, env);
  if (denied) return denied;
  return json({ ok: true, before: await snapshot(env.DB) });
}

export async function onRequestPost({ request, env }) {
  if (!env.DB) return json({ ok: false, error: 'not_configured' }, 503);
  await ensureSchema(env.DB);
  const denied = await authorizeAdmin(request, env);
  if (denied) return denied;
  let body = {};
  try { body = await request.json(); } catch {}
  if (body.confirm !== 'WIPE_ALL_DATA')
    return json({ ok: false, error: 'confirm_required' }, 400);
  const db = env.DB;
  const before = await snapshot(db);
  await db.batch([
    db.prepare(`DELETE FROM order_files`),
    db.prepare(`DELETE FROM orders`),
    db.prepare(`DELETE FROM point_ledger`),
    db.prepare(`DELETE FROM stripe_events`),
    db.prepare(`DELETE FROM sessions`),
    db.prepare(`DELETE FROM passkeys`),
    db.prepare(`DELETE FROM codes`),
    db.prepare(`DELETE FROM auth_challenges`),
    db.prepare(`DELETE FROM rate_hits`),
    db.prepare(`DELETE FROM monthly_usage`),
    db.prepare(`DELETE FROM site_stats`),
    db.prepare(`DELETE FROM users`),
  ]);
  const after = await snapshot(db);
  return json({ ok: true, before, after });
}
