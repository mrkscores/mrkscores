// GET /api/admin/users：站長後台帳號總覽（全部用戶＋聚合數字）。
// POST /api/admin/users {email, delta}：站長手動調整點數（補償／退款／
//   贈點），寫入 point_ledger kind=admin_adjust，餘額不得扣成負數。
// 認證同其他 admin API：登入 session 且 email 在 ADMIN_EMAIL 名單。
import { json, ensureSchema, authorizeAdmin, ledgerInsertStmt } from '../../_lib/platform.js';

const err = (status, error, message) => json({ ok: false, error, message }, status);

export async function onRequestGet({ request, env }) {
  if (!env.DB) return err(503, 'not_configured', '尚未接上資料庫。');
  const db = env.DB;
  await ensureSchema(db);
  const denied = await authorizeAdmin(request, env);
  if (denied) return denied;

  const { results } = await db.prepare(
    `SELECT u.email, u.name, u.phone, u.points, u.invite_code,
            u.invite_count, u.invite_earned, u.redeemed_invite, u.redeemed_code,
            u.created,
            (SELECT COUNT(*) FROM orders o WHERE o.email=u.email) AS orders_total,
            (SELECT COUNT(*) FROM orders o WHERE o.email=u.email AND o.status='completed') AS orders_done,
            (SELECT MAX(o.created) FROM orders o WHERE o.email=u.email) AS last_order,
            (SELECT COALESCE(SUM(points),0) FROM stripe_events s
              WHERE s.email=u.email AND s.credited=1) AS purchased_points,
            (SELECT COUNT(*) FROM passkeys p WHERE p.email=u.email) AS passkeys,
            (SELECT COUNT(*) FROM sessions ss
              WHERE ss.email=u.email AND ss.expires>?) AS active_sessions
       FROM users u
      ORDER BY u.created DESC, u.email LIMIT 500`
  ).bind(Date.now()).all();
  const users = (results || []).map(u => ({
    email: u.email, name: u.name || null, phone: u.phone || null,
    points: u.points, inviteCode: u.invite_code || null,
    inviteCount: u.invite_count || 0, inviteEarned: u.invite_earned || 0,
    redeemedInvite: !!u.redeemed_invite, redeemedCode: u.redeemed_code || null,
    created: u.created || null,
    ordersTotal: u.orders_total || 0, ordersDone: u.orders_done || 0,
    lastOrder: u.last_order || null,
    purchasedPoints: u.purchased_points || 0,
    passkeys: u.passkeys || 0, activeSessions: u.active_sessions || 0,
  }));

  const totalsRow = await db.prepare(
    `SELECT (SELECT COUNT(*) FROM users) AS users,
            (SELECT COALESCE(SUM(points),0) FROM users) AS points_outstanding,
            (SELECT COUNT(*) FROM orders) AS orders,
            (SELECT COUNT(*) FROM orders WHERE status='pending_confirmation') AS pending,
            (SELECT COUNT(*) FROM orders WHERE status='in_progress') AS in_progress,
            (SELECT COUNT(*) FROM orders WHERE status='awaiting_delivery_confirmation') AS awaiting,
            (SELECT COUNT(*) FROM orders WHERE status='completed') AS completed,
            (SELECT COUNT(*) FROM orders WHERE status='cancelled') AS cancelled,
            (SELECT COALESCE(SUM(pages),0) FROM orders WHERE status='completed') AS pages_done,
            (SELECT COALESCE(SUM(points),0) FROM stripe_events WHERE credited=1) AS purchased_points`
  ).first();
  let views = null;
  try {
    const v = await db.prepare(
      `SELECT v FROM site_stats WHERE k='views'`).first();
    views = v ? v.v : 0;
  } catch {}

  return json({
    ok: true,
    users,
    totals: {
      users: totalsRow?.users || 0,
      pointsOutstanding: totalsRow?.points_outstanding || 0,
      orders: totalsRow?.orders || 0,
      pending: totalsRow?.pending || 0,
      inProgress: totalsRow?.in_progress || 0,
      awaiting: totalsRow?.awaiting || 0,
      completed: totalsRow?.completed || 0,
      cancelled: totalsRow?.cancelled || 0,
      pagesDone: totalsRow?.pages_done || 0,
      purchasedPoints: totalsRow?.purchased_points || 0,
      views,
    },
  });
}

export async function onRequestPost({ request, env }) {
  if (!env.DB) return err(503, 'not_configured', '尚未接上資料庫。');
  const db = env.DB;
  await ensureSchema(db);
  const denied = await authorizeAdmin(request, env);
  if (denied) return denied;

  let body = {};
  try { body = await request.json(); } catch {}
  const email = String(body.email || '').trim().toLowerCase();
  const delta = Number(body.delta);
  if (!email || !Number.isSafeInteger(delta) || delta === 0 || Math.abs(delta) > 10000)
    return err(400, 'bad_adjust', 'email 與非零整數 delta（±10000 內）必填。');

  const user = await db.prepare('SELECT email, points FROM users WHERE email=?')
    .bind(email).first();
  if (!user) return err(404, 'user_not_found', '找不到這個帳號。');
  if (user.points + delta < 0)
    return err(400, 'insufficient_points',
      `餘額只有 ${user.points} 點，不能扣 ${-delta} 點。`);

  await db.batch([
    db.prepare('UPDATE users SET points=points+? WHERE email=? AND points+?>=0')
      .bind(delta, email, delta),
    ledgerInsertStmt(db, { email, delta, kind: 'admin_adjust' }),
  ]);
  const fresh = await db.prepare('SELECT points FROM users WHERE email=?')
    .bind(email).first();
  return json({ ok: true, email, delta, points: fresh?.points ?? null });
}

// DELETE /api/admin/users {email}：站長最高權限，永久刪除帳號全部資料
// （訂單+R2原譜/成品、點數紀錄、session、passkey、驗證碼、買點紀錄、users列）。
// 管理員本人帳號不可刪。
export async function onRequestDelete({ request, env }) {
  if (!env.DB) return err(503, 'not_configured', '尚未接上資料庫。');
  const db = env.DB;
  await ensureSchema(db);
  const denied = await authorizeAdmin(request, env);
  if (denied) return denied;
  let body;
  try { body = await request.json(); } catch { return err(400, 'bad_json', '請送 JSON {email}。'); }
  const email = String(body?.email || '').trim().toLowerCase();
  if (!email) return err(400, 'bad_email', '缺 email。');
  const admins = String(env.ADMIN_EMAIL || 'tingyichenbaritone@gmail.com')
    .split(',').map(s => s.trim().toLowerCase());
  if (admins.includes(email)) return err(403, 'cannot_delete_admin', '管理員帳號不可刪除。');
  const user = await db.prepare('SELECT email FROM users WHERE email=?').bind(email).first();
  if (!user) return err(404, 'not_found', '找不到這個帳號。');
  const orders = (await db.prepare('SELECT id, original_key FROM orders WHERE email=?')
    .bind(email).all()).results || [];
  if (env.FILES) {
    for (const o of orders) {
      const files = (await db.prepare('SELECT r2_key FROM order_files WHERE order_id=?')
        .bind(o.id).all()).results || [];
      for (const k of [o.original_key, ...files.map(f => f.r2_key)].filter(Boolean)) {
        try { await env.FILES.delete(k); } catch {}
      }
    }
  }
  await db.batch([
    db.prepare('DELETE FROM order_files WHERE order_id IN (SELECT id FROM orders WHERE email=?)').bind(email),
    db.prepare('DELETE FROM orders WHERE email=?').bind(email),
    db.prepare('DELETE FROM point_ledger WHERE email=?').bind(email),
    db.prepare('DELETE FROM sessions WHERE email=?').bind(email),
    db.prepare('DELETE FROM passkeys WHERE email=?').bind(email),
    db.prepare('DELETE FROM codes WHERE email=?').bind(email),
    db.prepare('DELETE FROM stripe_events WHERE email=?').bind(email),
    db.prepare('DELETE FROM users WHERE email=?').bind(email),
  ]);
  return json({ ok: true, deleted: email, ordersDeleted: orders.length });
}
