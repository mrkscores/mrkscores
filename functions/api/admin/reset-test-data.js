// 一次性全站重置（2026-12-25 Ting-Yi 明令：兩個帳號與全部紀錄刪光，
// 網站回到全新狀態，他要重新註冊模擬客人體驗）。執行完即移除，絕不常駐。
// GET：只驗管理員身分（數字查詢在正式站會卡住，故不查數字）。
// POST {confirm:"WIPE_ALL_DATA"}：清空 users / orders / order_files /
//   point_ledger / stripe_events / sessions / passkeys / codes /
//   auth_challenges / rate_hits / monthly_usage / site_stats。
// 保留：資料表結構本身。R2 檔案物件成孤兒（無紀錄指向、無法存取）。
import { json, ensureSchema, authorizeAdmin } from '../../_lib/platform.js';

export async function onRequestGet({ request, env }) {
  if (!env.DB) return json({ ok: false, error: 'not_configured' }, 503);
  await ensureSchema(env.DB);
  const denied = await authorizeAdmin(request, env);
  if (denied) return denied;
  return json({ ok: true });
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
  await env.DB.batch([
    env.DB.prepare(`DELETE FROM order_files`),
    env.DB.prepare(`DELETE FROM orders`),
    env.DB.prepare(`DELETE FROM point_ledger`),
    env.DB.prepare(`DELETE FROM stripe_events`),
    env.DB.prepare(`DELETE FROM sessions`),
    env.DB.prepare(`DELETE FROM passkeys`),
    env.DB.prepare(`DELETE FROM codes`),
    env.DB.prepare(`DELETE FROM auth_challenges`),
    env.DB.prepare(`DELETE FROM rate_hits`),
    env.DB.prepare(`DELETE FROM monthly_usage`),
    env.DB.prepare(`DELETE FROM site_stats`),
    env.DB.prepare(`DELETE FROM users`),
  ]);
  return json({ ok: true });
}
