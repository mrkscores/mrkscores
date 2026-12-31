// POST /api/admin/orders/{id}/notify-correction
// 寄修正版通知信給客人（hello@mrkscores.com，語言隨訂單）。
// 認證比照其他 admin 端點：管理員 session 或 x-admin-token。
import { json, ensureSchema, authorizeAdmin } from '../../../../_lib/platform.js';
import { sendCorrectionEmail } from '../../../../_lib/order-email.js';

export async function onRequestPost({ request, env, params }) {
  if (!env.DB)
    return json({ ok: false, error: 'not_configured', message: '訂單系統尚未接上資料庫。' }, 503);
  await ensureSchema(env.DB);
  const denied = await authorizeAdmin(request, env);
  if (denied) return denied;
  const id = String(params?.id ?? '');
  if (!id || id.length > 128)
    return json({ ok: false, error: 'not_found', message: '找不到這筆訂單。' }, 404);
  const row = await env.DB.prepare(
    `SELECT o.*, u.name AS user_name FROM orders o
       LEFT JOIN users u ON u.email=o.email WHERE o.id=?`
  ).bind(id).first();
  if (!row)
    return json({ ok: false, error: 'not_found', message: '找不到這筆訂單。' }, 404);
  const order = { id: row.id, email: row.email, name: row.user_name || null,
    language: row.language, original_name: row.original_name, ipa: row.ipa ? 1 : 0 };
  const emailSent = await sendCorrectionEmail(env, order, new URL(request.url).origin);
  return json({ ok: true, emailSent, order: { id: row.id, status: row.status } },
    emailSent ? 200 : 502);
}
