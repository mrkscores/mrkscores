// GET /api/orders/{id}/download?kind=pdf|forscore|goodnotes|original
// 本人限定（他人 404）；成品須訂單 completed（未完成 409）；原譜本人隨時可下。
import { json, ensureSchema, authUser } from '../../../_lib/platform.js';

const err = (status, error, message) => json({ ok: false, error, message }, status);

const KINDS = new Map([
  ['pdf', 'pdf'], ['forscore', 'forscore'], ['fs', 'forscore'],
  ['goodnotes', 'goodnotes'], ['gn', 'goodnotes'], ['original', 'original'],
]);
const EXT = { pdf: 'pdf', forscore: '4sc', goodnotes: 'goodnotes', original: 'pdf' };
const TYPE = {
  pdf: 'application/pdf', original: 'application/pdf',
  forscore: 'application/octet-stream', goodnotes: 'application/octet-stream',
};

function safeFileName(name, kind) {
  let base = String(name ?? '').split(/[\\/]/).pop()
    .replace(/[\u0000-\u001f\u007f"]/g, '').trim().slice(0, 200);
  if (!base) base = `mrkscores-${kind}`;
  if (!base.toLowerCase().endsWith('.' + EXT[kind])) base += '.' + EXT[kind];
  return base;
}

function contentDisposition(fileName) {
  const ascii = fileName.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, '');
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(fileName)}`;
}

export async function onRequestGet({ request, env, params }) {
  if (!env.DB || !env.FILES)
    return err(503, 'not_configured', '訂單系統尚未接上資料庫或檔案儲存。');
  const db = env.DB;
  await ensureSchema(db);
  const user = await authUser(db, request);
  if (!user) return err(401, 'unauthorized', '先登入再下載。');

  const id = String(params?.id ?? '');
  if (!id || id.length > 128) return err(404, 'not_found', '找不到這筆訂單。');

  const url = new URL(request.url);
  const kind = KINDS.get(String(url.searchParams.get('kind') ?? '').trim().toLowerCase());
  if (!kind)
    return err(400, 'bad_kind', 'kind 要是 pdf、forscore、goodnotes 或 original。');

  const order = await db.prepare('SELECT * FROM orders WHERE id=? AND email=?')
    .bind(id, user.email).first();
  if (!order) return err(404, 'not_found', '找不到這筆訂單。');

  if (kind !== 'original' && order.status !== 'completed')
    return err(409, 'not_completed', '這筆訂單還沒完成，成品完成後才能下載。');

  let key, fileName, contentType, size;
  if (kind === 'original') {
    key = order.original_key;
    fileName = safeFileName(order.original_name, kind);
    contentType = TYPE.original;
  } else {
    const row = await db.prepare(
      'SELECT * FROM order_files WHERE order_id=? AND kind=?'
    ).bind(id, kind).first();
    if (!row) return err(404, 'file_not_found', '這個格式的成品還沒上傳。');
    key = row.r2_key;
    fileName = safeFileName(row.file_name, kind);
    contentType = row.content_type || TYPE[kind];
    size = row.size;
  }
  if (!key) return err(404, 'file_not_found', '找不到這個檔案。');

  const obj = await env.FILES.get(key);
  if (!obj || obj.body == null)
    return err(404, 'file_not_found', '找不到這個檔案，請聯絡凱爺。');

  const headers = {
    'Content-Type': contentType,
    'Content-Disposition': contentDisposition(fileName),
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
  };
  const len = obj.size ?? size;
  if (Number.isSafeInteger(len) && len >= 0) headers['Content-Length'] = String(len);
  return new Response(obj.body, { status: 200, headers });
}
