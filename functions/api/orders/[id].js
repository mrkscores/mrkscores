// GET /api/orders/{id}：本人訂單詳情。他人訂單一律 404，不洩漏存在與否。
import { json, ensureSchema, authUser } from '../../_lib/platform.js';

const err = (status, error, message) => json({ ok: false, error, message }, status);

export async function onRequestGet({ request, env, params }) {
  if (!env.DB)
    return err(503, 'not_configured', '訂單系統尚未接上資料庫。');
  const db = env.DB;
  await ensureSchema(db);
  const user = await authUser(db, request);
  if (!user) return err(401, 'unauthorized', '先登入。');

  const id = String(params?.id ?? '');
  if (!id || id.length > 128) return err(404, 'not_found', '找不到這筆訂單。');

  const row = await db.prepare('SELECT * FROM orders WHERE id=? AND email=?')
    .bind(id, user.email).first();
  if (!row) return err(404, 'not_found', '找不到這筆訂單。');

  const { results } = await db.prepare(
    `SELECT kind,file_name,content_type,size,created
       FROM order_files WHERE order_id=? ORDER BY kind`
  ).bind(id).all();
  const files = (results || []).map(f => ({
    kind: f.kind, file_name: f.file_name, content_type: f.content_type,
    size: f.size, created: f.created,
  }));

  return json({
    ok: true,
    order: {
      id: row.id, email: row.email, status: row.status, language: row.language,
      format: row.format, pages: row.pages, points: row.points,
      original_name: row.original_name, created: row.created, updated: row.updated,
      files, fileKinds: files.map(f => f.kind),
    },
  });
}
