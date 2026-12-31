// /api/admin/orders/{id}
//   GET   訂單詳情（含客人 email/name、成品清單）
//   GET   ?download=original|pdf|forscore|goodnotes 串流 R2 檔案（管理員取原譜/成品；
//         不受 completed 限制；成品未上傳 409 file_not_ready、訂單/R2 物件不存在 404）
//   PATCH {status} 改狀態；{action:'cancel'} 或 {status:'cancelled'} 取消並退點（冪等）
//   POST  multipart 上傳成品（kind=pdf|forscore|goodnotes + file）；
//         或 JSON {action:'cancel'} 同 PATCH 取消。
// 認證：登入 session（Bearer）且 email 在 ADMIN_EMAIL 名單（未設預設
// hello@mrkscores.com）；x-admin-token 對 env.ADMIN_TOKEN 為可選備援，
// 未設 ADMIN_TOKEN 不 503。見 platform.js authorizeAdmin。
import { json, ensureSchema, ledgerInsertStmt, authorizeAdmin } from '../../../_lib/platform.js';
import { sendCompletionEmail, sendCorrectionEmail } from '../../../_lib/order-email.js';

const err = (status, error, message, extra = {}) =>
  json({ ok: false, error, message, ...extra }, status);

const STATUSES = new Set([
  'pending_confirmation', 'in_progress', 'awaiting_delivery_confirmation',
  'completed', 'cancelled',
]);
// completed 前依訂單 format 必須齊備的成品 kinds。
const REQUIRED_FILES = {
  pdf: ['pdf'],
  pdf_forscore: ['pdf', 'forscore'], 'pdf+forscore': ['pdf', 'forscore'],
  'pdf-forscore': ['pdf', 'forscore'],
  pdf_goodnotes: ['pdf', 'goodnotes'], 'pdf+goodnotes': ['pdf', 'goodnotes'],
  'pdf-goodnotes': ['pdf', 'goodnotes'],
  all: ['pdf', 'forscore', 'goodnotes'],
};
const MAX_DELIVERABLE_BYTES = 50 * 1024 * 1024;
const KINDS = new Map([
  ['pdf', 'pdf'], ['forscore', 'forscore'], ['fs', 'forscore'],
  ['goodnotes', 'goodnotes'], ['gn', 'goodnotes'],
]);
const EXT = { pdf: 'pdf', forscore: '4sc', goodnotes: 'goodnotes' };
const TYPE = {
  pdf: 'application/pdf',
  forscore: 'application/octet-stream',
  goodnotes: 'application/octet-stream',
};

async function loadOrder(db, id) {
  const row = await db.prepare(
    `SELECT o.*, u.name AS user_name, u.points AS user_points
       FROM orders o LEFT JOIN users u ON u.email=o.email
      WHERE o.id=?`
  ).bind(id).first();
  if (!row) return null;
  const { results } = await db.prepare(
    `SELECT kind,r2_key,file_name,content_type,size,created
       FROM order_files WHERE order_id=? ORDER BY kind`
  ).bind(id).all();
  const files = (results || []).map(f => ({
    kind: f.kind, r2_key: f.r2_key, file_name: f.file_name,
    content_type: f.content_type, size: f.size, created: f.created,
  }));
  return {
    id: row.id, email: row.email, name: row.user_name || null, status: row.status,
    language: row.language, format: row.format, pages: row.pages, points: row.points, highlight_role: row.highlight_role || null, ipa: row.ipa ? 1 : 0,
    original_key: row.original_key, original_name: row.original_name,
    created: row.created, updated: row.updated,
    userPoints: row.user_points ?? null,
    files, fileKinds: files.map(f => f.kind),
  };
}

function cleanFileName(name, kind) {
  let base = String(name ?? '').split(/[\\/]/).pop()
    .replace(/[\u0000-\u001f\u007f"]/g, '').trim().slice(0, 200);
  if (!base) base = `mrkscores-${kind}.${EXT[kind]}`;
  return base;
}

// 取消＋退款：單一 batch 原子完成且冪等。
// - 已 cancelled：直接回成功，不重退。
// - 退款兩步都以「本次轉 cancelled 的 updated 標記」＋「尚無 order_refund ledger」把關，
//   併發重複取消也不會退第二次（partial unique(kind,ref) 為最後防線）。
// - ledger balance_after 取退款後 users.points。
async function cancelOrder(db, id) {
  const before = await loadOrder(db, id);
  if (!before) return err(404, 'not_found', '找不到這筆訂單。');
  if (before.status === 'cancelled')
    return json({ ok: true, order: before, refunded: false, alreadyCancelled: true });

  const now = Math.max(Date.now(), (before.updated || 0) + 1);
  let results;
  try {
    results = await db.batch([
      db.prepare(
        `UPDATE orders SET status='cancelled', updated=? WHERE id=? AND status<>'cancelled'`
      ).bind(now, id),
      db.prepare(
        `UPDATE users SET points=points+?
          WHERE email=?
            AND EXISTS(SELECT 1 FROM orders WHERE id=? AND status='cancelled' AND updated=?)
            AND NOT EXISTS(SELECT 1 FROM point_ledger WHERE kind='order_refund' AND ref=?)`
      ).bind(before.points, before.email, id, now, id),
      ledgerInsertStmt(db, {
        email: before.email, delta: before.points, balanceAfter: null,
        kind: 'order_refund', ref: id, created: now,
        guard: `EXISTS(SELECT 1 FROM orders WHERE id=? AND status='cancelled' AND updated=?)
                AND NOT EXISTS(SELECT 1 FROM point_ledger WHERE kind='order_refund' AND ref=?)`,
        guardBinds: [id, now, id],
      }),
    ]);
  } catch {
    const after = await loadOrder(db, id).catch(() => null);
    if (after?.status === 'cancelled')
      return json({ ok: true, order: after, refunded: false, alreadyCancelled: true });
    return err(500, 'cancel_failed', '取消失敗，請稍後再試。');
  }

  const order = await loadOrder(db, id);
  const refunded = (results?.[1]?.meta?.changes ?? 0) === 1;
  return json({
    ok: true, order, refunded,
    alreadyCancelled: (results?.[0]?.meta?.changes ?? 0) !== 1,
    refundPoints: refunded ? before.points : 0,
    points: order?.userPoints ?? null,
  });
}

// 修正版通知信：POST {action:'notify_correction'}（或專用路由
// /api/admin/orders/{id}/notify-correction）。寄件人 hello@mrkscores.com。
export async function notifyCorrection(db, env, id, origin) {
  const order = await loadOrder(db, id);
  if (!order) return err(404, 'not_found', '找不到這筆訂單。');
  const emailSent = await sendCorrectionEmail(env, order, origin);
  return json({ ok: true, emailSent, order: { id: order.id, status: order.status } },
    emailSent ? 200 : 502);
}

async function patchOrder(db, env, id, body, origin) {
  if (body?.action === 'notify_correction')
    return notifyCorrection(db, env, id, origin);
  if (body?.action === 'cancel' || body?.status === 'cancelled')
    return cancelOrder(db, id);
  const status = String(body?.status ?? '');
  if (!STATUSES.has(status))
    return err(400, 'bad_status', 'status 不在訂單狀態清單裡。');

  const before = await loadOrder(db, id);
  if (!before) return err(404, 'not_found', '找不到這筆訂單。');
  if (before.status === 'cancelled')
    return err(409, 'order_cancelled', '這筆訂單已取消（點數已退），不能再改狀態。');

  if (status === 'completed') {
    const required = REQUIRED_FILES[before.format] || ['pdf'];
    const missing = required.filter(k => !before.fileKinds.includes(k));
    if (missing.length)
      return err(409, 'missing_files',
        `還缺成品（${missing.join('、')}），上傳齊全才能標完成。`, { missing });
  }

  await db.prepare(
    `UPDATE orders SET status=?, updated=? WHERE id=? AND status<>'cancelled'`
  ).bind(status, Date.now(), id).run();
  const order = await loadOrder(db, id);
  if (!order || order.status !== status) {
    if (order?.status === 'cancelled')
      return err(409, 'order_cancelled', '這筆訂單已取消（點數已退），不能再改狀態。');
    return err(500, 'update_failed', '狀態更新失敗，請稍後再試。');
  }
  // 抄好通知客人：只在「變成 completed」那一次寄（重複按完成不重寄），
  // 信中附我的訂單直達連結；寄信失敗不擋交付，emailSent 誠實回報。
  let emailSent = false;
  if (status === 'completed' && before.status !== 'completed')
    emailSent = await sendCompletionEmail(env, order, origin);
  return json({ ok: true, order, emailSent });
}

async function uploadDeliverable(db, env, id, request) {
  if (!env.FILES)
    return err(503, 'not_configured', '檔案儲存尚未接上（R2 未綁定）。');
  const before = await loadOrder(db, id);
  if (!before) return err(404, 'not_found', '找不到這筆訂單。');
  if (before.status === 'cancelled')
    return err(409, 'order_cancelled', '這筆訂單已取消，不能上傳成品。');

  let form;
  try { form = await request.formData(); }
  catch { return err(400, 'bad_form', '表單讀取失敗，請重新上傳。'); }

  const kind = KINDS.get(String(form.get('kind') ?? '').trim().toLowerCase());
  if (!kind) return err(400, 'bad_kind', 'kind 要是 pdf、forscore 或 goodnotes。');

  const file = form.get('file') || form.get('attachment');
  if (!file || typeof file !== 'object' || typeof file.arrayBuffer !== 'function' || !(file.size > 0))
    return err(400, 'file_required', '請附上成品檔。');
  if (file.size > MAX_DELIVERABLE_BYTES)
    return err(413, 'file_too_large', '成品檔上限 50MB。');

  const fileName = cleanFileName(file.name, kind);
  if (!fileName.toLowerCase().endsWith('.' + EXT[kind]))
    return err(400, 'bad_extension',
      `${kind} 成品要是 .${EXT[kind]} 檔（收到 ${fileName}）。`);

  const buf = await file.arrayBuffer();
  if (kind === 'pdf') {
    const head = new Uint8Array(buf.slice(0, 4));
    if (!(head[0] === 0x25 && head[1] === 0x50 && head[2] === 0x44 && head[3] === 0x46))
      return err(400, 'bad_pdf', '檔案不是 PDF。');
  }

  const replaced = before.fileKinds.includes(kind);
  const key = `deliverables/${id}/${kind}.${EXT[kind]}`;
  const now = Date.now();
  try {
    await env.FILES.put(key, buf, { httpMetadata: { contentType: TYPE[kind] } });
  } catch {
    return err(502, 'storage_failed', '成品上傳失敗，請稍後再試。');
  }

  let results;
  try {
    results = await db.batch([
      db.prepare(
        `INSERT INTO order_files(order_id,kind,r2_key,file_name,content_type,size,created)
         SELECT ?,?,?,?,?,?,?
          WHERE EXISTS(SELECT 1 FROM orders WHERE id=? AND status<>'cancelled')
         ON CONFLICT(order_id,kind) DO UPDATE SET
           r2_key=excluded.r2_key, file_name=excluded.file_name,
           content_type=excluded.content_type, size=excluded.size,
           created=excluded.created`
      ).bind(id, kind, key, fileName, TYPE[kind], file.size, now, id),
      db.prepare('UPDATE orders SET updated=? WHERE id=?').bind(now, id),
    ]);
  } catch {
    return err(500, 'upload_failed', '成品已上傳但紀錄寫入失敗，請重傳一次。');
  }
  if ((results?.[0]?.meta?.changes ?? 0) !== 1)
    return err(409, 'order_cancelled', '這筆訂單已取消，不能上傳成品。');

  const order = await loadOrder(db, id);
  return json({
    ok: true, order, replaced,
    file: order?.files.find(f => f.kind === kind) || null,
  }, replaced ? 200 : 201);
}

async function guard(request, env) {
  if (!env.DB)
    return { denied: err(503, 'not_configured', '訂單系統尚未接上資料庫。') };
  await ensureSchema(env.DB);
  const denied = await authorizeAdmin(request, env);
  if (denied) return { denied };
  return { db: env.DB };
}

const DOWNLOAD_KINDS = new Map([
  ['original', 'original'], ['pdf', 'pdf'],
  ['forscore', 'forscore'], ['fs', 'forscore'],
  ['goodnotes', 'goodnotes'], ['gn', 'goodnotes'],
]);
const DOWNLOAD_EXT = { original: 'pdf', ...EXT };
const DOWNLOAD_TYPE = { original: 'application/pdf', ...TYPE };

async function adminDownload(db, env, id, kindRaw) {
  const kind = DOWNLOAD_KINDS.get(String(kindRaw ?? '').trim().toLowerCase());
  if (!kind)
    return err(400, 'bad_kind', 'download 要是 original、pdf、forscore 或 goodnotes。');
  if (!env.FILES)
    return err(503, 'not_configured', '檔案儲存尚未接上（R2 未綁定）。');
  const order = await loadOrder(db, id);
  if (!order) return err(404, 'not_found', '找不到這筆訂單。');

  let key, fileName, contentType, size;
  if (kind === 'original') {
    key = order.original_key;
    fileName = cleanFileName(order.original_name, 'pdf');
    contentType = DOWNLOAD_TYPE.original;
  } else {
    const row = order.files.find(f => f.kind === kind);
    if (!row)
      return err(409, 'file_not_ready', `這個格式的成品（${kind}）還沒上傳。`);
    key = row.r2_key;
    fileName = cleanFileName(row.file_name, kind);
    contentType = row.content_type || DOWNLOAD_TYPE[kind];
    size = row.size;
  }
  if (!fileName.toLowerCase().endsWith('.' + DOWNLOAD_EXT[kind]))
    fileName += '.' + DOWNLOAD_EXT[kind];
  if (!key) return err(404, 'file_not_found', '找不到這個檔案。');

  const obj = await env.FILES.get(key);
  if (!obj || obj.body == null)
    return err(404, 'file_not_found', 'R2 裡找不到這個檔案。');

  const ascii = fileName.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, '');
  const headers = {
    'Content-Type': contentType,
    'Content-Disposition':
      `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(fileName)}`,
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
  };
  const len = obj.size ?? size;
  if (Number.isSafeInteger(len) && len >= 0) headers['Content-Length'] = String(len);
  return new Response(obj.body, { status: 200, headers });
}

export async function onRequestGet({ request, env, params }) {
  const { db, denied } = await guard(request, env);
  if (denied) return denied;
  const id = String(params?.id ?? '');
  if (!id || id.length > 128) return err(404, 'not_found', '找不到這筆訂單。');
  const url = new URL(request.url);
  if (url.searchParams.has('download'))
    return adminDownload(db, env, id, url.searchParams.get('download'));
  const order = await loadOrder(db, id);
  if (!order) return err(404, 'not_found', '找不到這筆訂單。');
  return json({ ok: true, order });
}

export async function onRequestPatch({ request, env, params }) {
  const { db, denied } = await guard(request, env);
  if (denied) return denied;
  const id = String(params?.id ?? '');
  if (!id || id.length > 128) return err(404, 'not_found', '找不到這筆訂單。');
  let body;
  try { body = await request.json(); }
  catch { return err(400, 'bad_json', '請送 JSON：{status} 或 {action:"cancel"}。'); }
  return patchOrder(db, env, id, body, new URL(request.url).origin);
}

export async function onRequestPost({ request, env, params }) {
  const { db, denied } = await guard(request, env);
  if (denied) return denied;
  const id = String(params?.id ?? '');
  if (!id || id.length > 128) return err(404, 'not_found', '找不到這筆訂單。');
  const type = request.headers.get('content-type') || '';
  if (type.includes('application/json')) {
    let body;
    try { body = await request.json(); }
    catch { return err(400, 'bad_json', '請送 JSON 或 multipart 上傳。'); }
    return patchOrder(db, env, id, body, new URL(request.url).origin);
  }
  return uploadDeliverable(db, env, id, request);
}

// DELETE 永久抹除訂單：退回未退點數、刪 R2 原譜與成品、刪 order_files、
// point_ledger（ref=id）、monthly_usage 扣回頁數、刪 orders 列。
// 如同用戶從未提交（站長 2026-12-26 要求）。
export async function onRequestDelete({ request, env, params }) {
  const { db, denied } = await guard(request, env);
  if (denied) return denied;
  const id = String(params?.id ?? '');
  if (!id || id.length > 128) return err(404, 'not_found', '找不到這筆訂單。');
  const row = await db.prepare('SELECT * FROM orders WHERE id=?').bind(id).first();
  if (!row) return err(404, 'not_found', '找不到這筆訂單。');
  const files = (await db.prepare('SELECT r2_key FROM order_files WHERE order_id=?')
    .bind(id).all()).results || [];
  if (env.FILES) {
    const keys = [row.original_key, ...files.map(f => f.r2_key)].filter(Boolean);
    for (const k of keys) { try { await env.FILES.delete(k); } catch {} }
  }
  const month = new Date(row.created || Date.now()).toISOString().slice(0, 7);
  const stmts = [
    db.prepare('DELETE FROM order_files WHERE order_id=?').bind(id),
    db.prepare('DELETE FROM point_ledger WHERE ref=?').bind(id),
    db.prepare('UPDATE monthly_usage SET pages_used=MAX(0,pages_used-?) WHERE month=?')
      .bind(row.pages || 0, month),
    db.prepare('DELETE FROM orders WHERE id=?').bind(id),
  ];
  if (row.status !== 'cancelled' && row.points > 0)
    stmts.unshift(db.prepare('UPDATE users SET points=points+? WHERE email=?')
      .bind(row.points, row.email));
  await db.batch(stmts);
  return json({ ok: true, deleted: id,
    refundedPoints: row.status !== 'cancelled' ? (row.points || 0) : 0 });
}
