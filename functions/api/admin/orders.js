// GET /api/admin/orders?status=&limit=：管理員訂單列表（含客人 email/name、成品 kinds）。
// 認證：登入 session（Bearer）且 email 在 ADMIN_EMAIL 名單（未設預設
// hello@mrkscores.com）；x-admin-token 對 env.ADMIN_TOKEN 為可選備援，
// 未設 ADMIN_TOKEN 不 503。見 platform.js authorizeAdmin。
import { json, ensureSchema, authorizeAdmin } from '../../_lib/platform.js';

const err = (status, error, message) => json({ ok: false, error, message }, status);
const STATUSES = new Set([
  'pending_confirmation', 'in_progress', 'awaiting_delivery_confirmation',
  'completed', 'cancelled',
]);

export async function onRequestGet({ request, env }) {
  if (!env.DB)
    return err(503, 'not_configured', '訂單系統尚未接上資料庫。');
  const db = env.DB;
  await ensureSchema(db);
  const denied = await authorizeAdmin(request, env);
  if (denied) return denied;

  const url = new URL(request.url);
  const status = url.searchParams.get('status');
  if (status !== null && status !== '' && !STATUSES.has(status))
    return err(400, 'bad_status', 'status 不在訂單狀態清單裡。');
  const limitRaw = Number(url.searchParams.get('limit'));
  const limit = Number.isSafeInteger(limitRaw) && limitRaw > 0
    ? Math.min(limitRaw, 500) : 200;

  const { results } = await db.prepare(
    `SELECT o.*, u.name AS user_name
       FROM orders o LEFT JOIN users u ON u.email=o.email
      WHERE (? IS NULL OR o.status=?)
      ORDER BY o.created DESC, o.id DESC LIMIT ?`
  ).bind(status || null, status || null, limit).all();
  const rows = results || [];

  const filesMap = new Map(rows.map(r => [r.id, []]));
  if (rows.length) {
    const marks = rows.map(() => '?').join(',');
    const fr = await db.prepare(
      `SELECT order_id,kind,file_name,content_type,size,created
         FROM order_files WHERE order_id IN (${marks}) ORDER BY kind`
    ).bind(...rows.map(r => r.id)).all();
    for (const f of fr.results || []) {
      if (!filesMap.has(f.order_id)) filesMap.set(f.order_id, []);
      filesMap.get(f.order_id).push({
        kind: f.kind, file_name: f.file_name, content_type: f.content_type,
        size: f.size, created: f.created,
      });
    }
  }

  return json({
    ok: true,
    orders: rows.map(r => {
      const files = filesMap.get(r.id) || [];
      return {
        id: r.id, email: r.email, name: r.user_name || null, status: r.status,
        language: r.language, format: r.format, pages: r.pages, points: r.points, highlight_role: r.highlight_role || null, ipa: r.ipa ? 1 : 0,
        original_key: r.original_key, original_name: r.original_name,
        created: r.created, updated: r.updated,
        files, fileKinds: files.map(f => f.kind),
      };
    }),
  });
}
