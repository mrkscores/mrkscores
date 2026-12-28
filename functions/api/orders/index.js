// 凱爺抄譜訂單：POST 建立訂單（上傳原譜 PDF、原子扣點）、GET 本人訂單列表。
// 依賴 A 段 functions/_lib/platform.js 契約：
//   json(obj,status), ensureSchema(db), authUser(db,request), publicUser(u),
//   pointsForOrder(pages,format)
// 綁定：D1 = env.DB、R2 = env.FILES。
// 選填 env：RESEND_API_KEY / RESEND_FROM / NOTIFY_EMAIL（新訂單通知信）。
import { json, ensureSchema, authUser, publicUser, pointsForOrder, ledgerInsertStmt } from '../../_lib/platform.js';

const MAX_PDF_BYTES = 25 * 1024 * 1024;
const MAX_PAGES = 500;

const err = (status, error, message, extra = {}) =>
  json({ ok: false, error, message, ...extra }, status);

// 11 種標注語言：接受代碼或名稱，統一存前端 ANNO 顯示名稱。
const LANGUAGES = new Map([
  ['sc', '简体中文'], ['zh-cn', '简体中文'], ['zh-hans', '简体中文'],
  ['simplified chinese', '简体中文'], ['简体中文', '简体中文'], ['簡體中文', '简体中文'],
  ['tc', '繁體中文'], ['zh-tw', '繁體中文'], ['zh-hant', '繁體中文'],
  ['traditional chinese', '繁體中文'], ['繁體中文', '繁體中文'], ['繁体中文', '繁體中文'],
  ['en', 'English'], ['english', 'English'],
  ['ja', '日本語'], ['jp', '日本語'], ['japanese', '日本語'], ['日本語', '日本語'],
  ['ko', '한국어'], ['korean', '한국어'], ['한국어', '한국어'],
  ['de', 'Deutsch'], ['german', 'Deutsch'], ['deutsch', 'Deutsch'],
  ['fr', 'Français'], ['french', 'Français'], ['français', 'Français'], ['francais', 'Français'],
  ['es', 'Español'], ['spanish', 'Español'], ['español', 'Español'], ['espanol', 'Español'],
  ['it', 'Italiano'], ['italian', 'Italiano'], ['italiano', 'Italiano'],
  ['pt', 'Português'], ['portuguese', 'Português'], ['português', 'Português'], ['portugues', 'Português'],
  ['ru', 'Русский'], ['russian', 'Русский'], ['русский', 'Русский'],
]);

const FORMATS = new Map([
  ['pdf', 'pdf'],
  ['pdf_forscore', 'pdf_forscore'], ['pdf-forscore', 'pdf_forscore'], ['pdf+forscore', 'pdf_forscore'],
  ['forscore', 'pdf_forscore'], ['fs', 'pdf_forscore'],
  ['pdf_goodnotes', 'pdf_goodnotes'], ['pdf-goodnotes', 'pdf_goodnotes'], ['pdf+goodnotes', 'pdf_goodnotes'],
  ['goodnotes', 'pdf_goodnotes'], ['gn', 'pdf_goodnotes'],
  ['all', 'all'],
]);
// platform.js pointsForOrder 的格式詞彙是 pdf+forscore / pdf+goodnotes，
// 訂單 API/DB 存 pdf_forscore / pdf_goodnotes，計算時翻譯過去。
const POINTS_FORMAT = {
  pdf: 'pdf', pdf_forscore: 'pdf+forscore',
  pdf_goodnotes: 'pdf+goodnotes', all: 'all',
};

function cleanFileName(name, fallback = 'score.pdf') {
  const base = String(name ?? '').split(/[\\/]/).pop()
    .replace(/[\u0000-\u001f\u007f"]/g, '').trim().slice(0, 200);
  return base || fallback;
}

function publicOrder(row, files = []) {
  return {
    id: row.id,
    email: row.email,
    status: row.status,
    language: row.language,
    format: row.format,
    pages: row.pages,
    points: row.points,
    highlight_role: row.highlight_role || null,
    ipa: row.ipa ? 1 : 0,
    original_name: row.original_name,
    created: row.created,
    updated: row.updated,
    files,
    fileKinds: files.map(f => f.kind),
  };
}

async function filesForOrders(db, ids) {
  const map = new Map(ids.map(id => [id, []]));
  if (!ids.length) return map;
  const marks = ids.map(() => '?').join(',');
  const { results } = await db.prepare(
    `SELECT order_id,kind,file_name,content_type,size,created
       FROM order_files WHERE order_id IN (${marks}) ORDER BY kind`
  ).bind(...ids).all();
  for (const f of results || []) {
    if (!map.has(f.order_id)) map.set(f.order_id, []);
    map.get(f.order_id).push({
      kind: f.kind, file_name: f.file_name, content_type: f.content_type,
      size: f.size, created: f.created,
    });
  }
  return map;
}

async function notifyNewOrder(env, order, user) {
  if (!env.RESEND_API_KEY) return false;
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.RESEND_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: env.RESEND_FROM || '凱爺抄譜 Mr. K Scores <onboarding@resend.dev>',
        to: [env.NOTIFY_EMAIL || 'hello@mrkscores.com'],
        reply_to: order.email,
        subject: `[凱爺抄譜] 新訂單 ${order.id}（${order.pages} 頁 / ${order.points} 點）`,
        text: [
          `新訂單 ${order.id}`,
          `客人：${user?.name || ''} <${order.email}>`,
          `標注語言：${order.language}`,
          `交付格式：${order.format}`,
          ...(order.highlight_role ? [`角色高光：${order.highlight_role}（歌劇譜，整段聲樂行黃色高光）`] : []),
          ...(order.ipa ? [`紫色 IPA 發音：要（逐音節嚴格學術 IPA${order.highlight_role ? '，只寫 ' + order.highlight_role : '，全角色'}；同價不加點）`] : []),
          `頁數：${order.pages}，扣點：${order.points}`,
          `原譜檔名：${order.original_name}`,
          `R2：${order.original_key}`,
          '請到管理後台確認後開始製作。',
        ].join('\n'),
      }),
    });
    return !!res.ok;
  } catch {
    return false;
  }
}

export async function onRequestPost({ request, env }) {
  if (!env.DB || !env.FILES)
    return err(503, 'not_configured', '訂單系統尚未接上資料庫或檔案儲存，暫時不能下單。');
  const db = env.DB;
  await ensureSchema(db);

  const user = await authUser(db, request);
  if (!user) return err(401, 'unauthorized', '先登入再下單。');
  if (!String(user.phone ?? '').trim())
    return err(403, 'need_phone', '先綁定手機號，才能使用點數下單。');

  let form;
  try { form = await request.formData(); }
  catch { return err(400, 'bad_form', '表單讀取失敗，請重新送出。'); }

  const file = form.get('file') || form.get('attachment') || form.get('score');
  if (!file || typeof file !== 'object' || typeof file.arrayBuffer !== 'function' || !(file.size > 0))
    return err(400, 'file_required', '請附上樂譜 PDF。');
  if (file.size > MAX_PDF_BYTES)
    return err(413, 'file_too_large', '樂譜 PDF 上限 25MB。');

  const pagesRaw = String(form.get('pages') ?? '').trim();
  if (!/^\d+$/.test(pagesRaw))
    return err(400, 'bad_pages', '頁數要是正整數。');
  const pages = Number(pagesRaw);
  if (!Number.isSafeInteger(pages) || pages < 1 || pages > MAX_PAGES)
    return err(400, 'bad_pages', `頁數要在 1–${MAX_PAGES} 之間。`);

  const languageRaw = String(form.get('language') ?? '').trim();
  if (!languageRaw || languageRaw.length > 40)
    return err(400, 'bad_language', '請選擇標注語言。');
  const language = LANGUAGES.get(languageRaw.toLowerCase());
  if (!language) return err(400, 'bad_language', '這個標注語言不在支援清單裡。');

  const format = FORMATS.get(String(form.get('format') ?? '').trim().toLowerCase());
  if (!format)
    return err(400, 'bad_format', '交付格式要是 pdf、pdf_forscore、pdf_goodnotes 或 all。');

  // 角色高光（選填）：客人填角色在譜上的正式原文名稱，空=不要高光。
  const highlightRole = String(form.get('highlight_role') ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 60) || null;
  // 紫色 IPA 發音（選填加選，同價不加點）：ipa=1/true/yes/on。
  const ipa = /^(1|true|yes|on)$/i.test(String(form.get('ipa') ?? '').trim()) ? 1 : 0;

  let points;
  try { points = pointsForOrder(pages, POINTS_FORMAT[format]); }
  catch { return err(400, 'bad_format', '交付格式不對。'); }
  if (!Number.isSafeInteger(points) || points < 1)
    return err(400, 'bad_points', '點數計算失敗，請檢查頁數與格式。');

  const buf = await file.arrayBuffer();
  const head = new Uint8Array(buf.slice(0, 4));
  if (!(head[0] === 0x25 && head[1] === 0x50 && head[2] === 0x44 && head[3] === 0x46)) // %PDF
    return err(400, 'bad_pdf', '檔案不是 PDF，請附上樂譜 PDF。');

  const orderId = crypto.randomUUID();
  const originalKey = `originals/${orderId}/original.pdf`;
  const originalName = cleanFileName(file.name);
  const now = Date.now();

  // 先放 R2，再用單一 D1 batch 原子完成：建單（餘額/手機條件把關）→ 扣點 → ledger。
  // 任一步失敗都刪掉 R2 物件，不留孤兒檔、不留單、不扣點。
  try {
    await env.FILES.put(originalKey, buf, {
      httpMetadata: { contentType: 'application/pdf' },
    });
  } catch {
    return err(502, 'storage_failed', '樂譜上傳失敗，請稍後再試。');
  }

  let results;
  try {
    results = await db.batch([
      // 1) 只有綁了手機且餘額足夠才建單；這列同時是後兩步的把關標記。
      db.prepare(
        `INSERT INTO orders(id,email,status,language,format,pages,points,highlight_role,ipa,original_key,original_name,created,updated)
         SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?
          WHERE EXISTS(SELECT 1 FROM users
                        WHERE email=? AND phone IS NOT NULL AND TRIM(phone)<>'' AND points>=?)`
      ).bind(orderId, user.email, 'pending_confirmation', language, format, pages, points, highlightRole, ipa,
             originalKey, originalName, now, now, user.email, points),
      // 2) 訂單建成了才扣點（batch 是交易，條件與第 1 步一致，不會競態超扣）。
      db.prepare(
        `UPDATE users SET points=points-?
          WHERE email=? AND points>=?
            AND EXISTS(SELECT 1 FROM orders WHERE id=? AND email=?)`
      ).bind(points, user.email, points, orderId, user.email),
      // 3) ledger 的 balance_after 直接取扣點後 users.points，競態下也正確；
      //    訂單沒建成就不寫 ledger。partial unique(kind,ref) 防重複扣點紀錄。
      ledgerInsertStmt(db, {
        email: user.email, delta: -points, balanceAfter: null,
        kind: 'order_debit', ref: orderId, created: now,
        guard: 'EXISTS(SELECT 1 FROM orders WHERE id=? AND email=?)',
        guardBinds: [orderId, user.email],
      }),
    ]);
  } catch {
    await env.FILES.delete(originalKey).catch(() => {});
    return err(500, 'order_failed', '下單失敗，點數沒有扣除，請稍後再試。');
  }

  const changes = i => results?.[i]?.meta?.changes ?? 0;
  if (changes(0) !== 1) {
    // 沒建單：不是手機被解綁，就是餘額不足（競態下也走這裡）。
    await env.FILES.delete(originalKey).catch(() => {});
    const fresh = await db.prepare('SELECT phone,points FROM users WHERE email=?')
      .bind(user.email).first().catch(() => null);
    if (fresh && !String(fresh.phone ?? '').trim())
      return err(403, 'need_phone', '先綁定手機號，才能使用點數下單。');
    return err(402, 'insufficient_points',
      `點數不足：這份譜要 ${points} 點，你現在有 ${fresh?.points ?? user.points ?? 0} 點。`,
      { need: points, have: fresh?.points ?? user.points ?? 0 });
  }
  if (changes(1) !== 1 || changes(2) !== 1) {
    // 理論上 batch 交易內不可能發生；真發生時訂單與原譜都保留供人工核對，不刪檔。
    return err(500, 'order_failed', '訂單已建立但扣點紀錄異常，凱爺會人工核對，請勿重複下單。',
      { orderId });
  }

  const [orderRow, freshUser] = await Promise.all([
    db.prepare('SELECT * FROM orders WHERE id=?').bind(orderId).first(),
    db.prepare('SELECT * FROM users WHERE email=?').bind(user.email).first(),
  ]);
  const order = publicOrder(orderRow || {
    id: orderId, email: user.email, status: 'pending_confirmation', language, format,
    pages, points, highlight_role: highlightRole, ipa, original_name: originalName, created: now, updated: now,
  }, []);
  // 通知信失敗不推翻訂單，只在回應標 notify:false。
  const notify = await notifyNewOrder(env,
    { ...order, original_key: originalKey }, freshUser || user);

  return json({
    ok: true,
    order,
    user: publicUser(freshUser || user),
    points: freshUser?.points ?? (user.points - points),
    notify,
  }, 201);
}

export async function onRequestGet({ request, env }) {
  if (!env.DB)
    return err(503, 'not_configured', '訂單系統尚未接上資料庫。');
  const db = env.DB;
  await ensureSchema(db);
  const user = await authUser(db, request);
  if (!user) return err(401, 'unauthorized', '先登入。');

  const url = new URL(request.url);
  const limitRaw = Number(url.searchParams.get('limit'));
  const limit = Number.isSafeInteger(limitRaw) && limitRaw > 0
    ? Math.min(limitRaw, 200) : 100;

  const { results } = await db.prepare(
    'SELECT * FROM orders WHERE email=? ORDER BY created DESC, id DESC LIMIT ?'
  ).bind(user.email, limit).all();
  const rows = results || [];
  const filesMap = await filesForOrders(db, rows.map(r => r.id));
  return json({ ok: true, orders: rows.map(r => publicOrder(r, filesMap.get(r.id) || [])) });
}
