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

// DELETE /api/orders/{id}：客人自己刪除樂譜資料（站長 2026-12-27）。
// 只刪本人訂單（他人一律 404）；R2 原譜與成品真刪、order_files 與訂單紀錄移除。
// 點數不退（已扣點保留，point_ledger 帳本不動保持一致）。
export async function onRequestDelete({ request, env, params }) {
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

  const files = (await db.prepare('SELECT r2_key FROM order_files WHERE order_id=?')
    .bind(id).all()).results || [];
  if (env.FILES) {
    const keys = [row.original_key, ...files.map(f => f.r2_key)].filter(Boolean);
    for (const k of keys) { try { await env.FILES.delete(k); } catch {} }
  }
  await db.batch([
    db.prepare('DELETE FROM order_files WHERE order_id=?').bind(id),
    db.prepare('DELETE FROM orders WHERE id=? AND email=?').bind(id, user.email),
  ]);
  return json({ ok: true, deleted: id });
}
