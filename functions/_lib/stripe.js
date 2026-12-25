// Mr. K Scores — Stripe 買 K 點自動入帳核心（Cloudflare Pages Functions / WebCrypto）
// 只含純邏輯：建 Checkout Session、自動確保 webhook endpoint、
// webhook / 回站 confirm 入帳。handler 負責 auth / env / HTTP 封裝。
//
// 零人工鑰匙：唯一要人工貼的只有 STRIPE_SECRET_KEY
//   sk_test_…（測試）/ sk_live_…（正式），換值即切換模式。
// STRIPE_WEBHOOK_SECRET 不需要：webhook endpoint 由程式用 secret key
// 自動建立（建立回應的 signing secret 直接丟棄），收到通知只把 body
// 當不可信提示，拿 event id 向 Stripe API 回查真事件才入帳。
// 若 env 恰好有舊 whsec 且通知帶簽名，仍可走簽名驗證舊路徑（相容）。
// 付款回站另有 confirm 備援（回查 session 入帳），webhook 沒到也不漏。
//
// 冪等鍵統一用 Checkout Session id：point_ledger.ref 與
// stripe_events.event_id 欄位都存 session id（欄位名沿用舊 schema），
// webhook 與 confirm 誰先到誰入帳，另一邊一律 duplicate，只入一次。
// 依賴 schema（A 段 platform.js ensureSchema 建立）：
//   users(email, points)
//   stripe_events(event_id PK, email, points, credited INTEGER DEFAULT 0, created)
//   point_ledger(email, delta, balance_after, kind, ref, created)
//     + partial unique index on (kind, ref)

// 四檔白名單：1 K 點 = US$1 = 抄 1 頁 PDF；金額為美分。
// 注意：A 段 platform.js 若也匯出 PACKS，形狀須與此對齊（陣列 {points, cents}），
// 本模組不 import platform 的 PACKS，避免形狀未定時耦合。
export const PACKS = Object.freeze([
  Object.freeze({ points: 10, cents: 950 }),
  Object.freeze({ points: 30, cents: 2550 }),
  Object.freeze({ points: 50, cents: 3750 }),
  Object.freeze({ points: 100, cents: 7000 }),
]);

export function packForPoints(points) {
  const n = typeof points === 'string' && /^\d+$/.test(points.trim())
    ? Number(points.trim())
    : points;
  if (!Number.isInteger(n)) return null;
  return PACKS.find(p => p.points === n) || null;
}

const normEmail = e => String(e ?? '').trim().toLowerCase();

// ---------------------------------------------------------------- 簽名驗證
// Stripe-Signature: t=<unix秒>,v1=<hex>[,v1=<hex>…]（金鑰輪替時多個 v1，任一符合即可）
// 簽名內容 = `${t}.${rawBody}`，HMAC-SHA256，hex。時間容差 300 秒防重放。
export async function verifyStripeSignature(rawBody, header, secret, nowSec) {
  if (!secret || !header) return false;
  let t = null;
  const v1s = [];
  for (const part of String(header).split(',')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    const v = part.slice(i + 1).trim();
    if (k === 't' && t === null) t = v;
    else if (k === 'v1' && v) v1s.push(v.toLowerCase());
  }
  if (!t || !/^\d+$/.test(t) || v1s.length === 0) return false;
  const now = Number.isInteger(nowSec) ? nowSec : Math.floor(Date.now() / 1000);
  if (Math.abs(now - Number(t)) > 300) return false;

  const enc = new TextEncoder();
  const bodyBytes = typeof rawBody === 'string'
    ? enc.encode(rawBody)
    : rawBody instanceof Uint8Array
      ? rawBody
      : new Uint8Array(rawBody ?? []);
  const prefix = enc.encode(`${t}.`);
  const signed = new Uint8Array(prefix.length + bodyBytes.length);
  signed.set(prefix);
  signed.set(bodyBytes, prefix.length);

  const key = await crypto.subtle.importKey(
    'raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = await crypto.subtle.sign('HMAC', key, signed);
  const expected = [...new Uint8Array(mac)]
    .map(b => b.toString(16).padStart(2, '0')).join('');

  // 常數時間比較（長度不同也跑完整圈，不提早洩漏位置資訊）
  let matched = false;
  for (const candidate of v1s) {
    let diff = candidate.length ^ expected.length;
    const len = Math.max(candidate.length, expected.length);
    for (let i = 0; i < len; i++) {
      diff |= (candidate.charCodeAt(i) || 0) ^ (expected.charCodeAt(i) || 0);
    }
    if (diff === 0) matched = true;
  }
  return matched;
}


// ---------------------------------------------------------------- Stripe API 小工具
// 回 { ok, status, data }；網路失敗往外丟。錯誤只帶 status/code，
// 絕不把 secret key 或 Stripe message 帶進 log / 回應。
async function stripeApi(secret, path, { method = 'GET', form = null, fetchImpl } = {}) {
  const doFetch = fetchImpl || fetch;
  const res = await doFetch(`https://api.stripe.com${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${secret}`,
      ...(form ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}),
      ...(method === 'POST' && crypto.randomUUID
        ? { 'Idempotency-Key': crypto.randomUUID() } : {}),
    },
    ...(form ? { body: form.toString() } : {}),
  });
  let data = null;
  try { data = await res.json(); } catch { /* 非 JSON 回應 data=null */ }
  return { ok: !!res.ok, status: res.status, data };
}

// ---------------------------------------------------------------- 自動確保 webhook endpoint
// 用 secret key 查現有 endpoints：已有同 origin 的 /api/stripe-webhook
// 且訂閱 checkout.session.completed（或 *）就沿用；沒有就自動建立。
// test/live 由 secret key 模式決定，preview/production origin 各建各的。
// 建立回應含 signing secret：不記錄、不回傳、不寫檔，直接丟棄——
// 驗證靠收到通知後向 Stripe API 回查事件，不需要它。
// 失敗丟 Error（只帶 status/code）；呼叫端不擋 checkout，confirm 備援可入帳。
export async function ensureWebhookEndpoint({ env, origin, fetchImpl } = {}) {
  const secret = env?.STRIPE_SECRET_KEY;
  if (!secret) {
    const e = new Error('stripe_not_configured');
    e.code = 'stripe_not_configured'; e.status = 503;
    throw e;
  }
  const url = `${origin}/api/stripe-webhook`;
  const list = await stripeApi(secret, '/v1/webhook_endpoints?limit=100', { fetchImpl });
  if (!list.ok) {
    const e = new Error('stripe_error');
    e.code = 'stripe_error'; e.status = 502; e.stripeStatus = list.status;
    e.stripeCode = list.data?.error?.code || list.data?.error?.type || null;
    throw e;
  }
  const existing = (Array.isArray(list.data?.data) ? list.data.data : []).find(ep =>
    ep?.url === url && ep?.status !== 'disabled' &&
    (Array.isArray(ep?.enabled_events) &&
      (ep.enabled_events.includes('checkout.session.completed') ||
       ep.enabled_events.includes('*'))));
  if (existing) return { ok: true, created: false, id: existing.id ?? null };

  const form = new URLSearchParams();
  form.set('url', url);
  form.set('enabled_events[0]', 'checkout.session.completed');
  form.set('description', 'Mr. K Scores auto (points credit; verified by API re-fetch)');
  const made = await stripeApi(secret, '/v1/webhook_endpoints',
    { method: 'POST', form, fetchImpl });
  if (!made.ok || !made.data?.id) {
    const e = new Error('stripe_error');
    e.code = 'stripe_error'; e.status = 502; e.stripeStatus = made.status;
    e.stripeCode = made.data?.error?.code || made.data?.error?.type || null;
    throw e;
  }
  // made.data.secret 在此丟棄，永不外流。
  return { ok: true, created: true, id: made.data.id };
}

// ---------------------------------------------------------------- 建 Checkout Session
// 成功回 { ok:true, url, id }；失敗丟 Error（.code / .status 供 handler 對映）：
//   invalid_pack(400) / stripe_not_configured(503) / stripe_error(502)
// 錯誤訊息絕不含 secret key；Stripe 回的 message 也不透傳，只帶 code。
export async function createCheckoutSession({ env, origin, email, points, fetchImpl } = {}) {
  const pack = packForPoints(points);
  if (!pack) {
    const e = new Error('invalid_pack');
    e.code = 'invalid_pack'; e.status = 400;
    throw e;
  }
  const secret = env?.STRIPE_SECRET_KEY;
  if (!secret) {
    const e = new Error('stripe_not_configured');
    e.code = 'stripe_not_configured'; e.status = 503;
    throw e;
  }
  const who = normEmail(email);
  const form = new URLSearchParams();
  form.set('mode', 'payment');
  form.set('line_items[0][price_data][currency]', 'usd');
  form.set('line_items[0][price_data][unit_amount]', String(pack.cents));
  form.set('line_items[0][price_data][product_data][name]',
    `Mr. K Scores ${pack.points} K points`);
  form.set('line_items[0][quantity]', '1');
  form.set('customer_email', who);
  form.set('client_reference_id', who);
  // metadata 是入帳核對依據（email + points；webhook/confirm 都先向 Stripe 回查真 session），pack 與 points 同值方便對帳；
  // payment_intent_data 同步一份，讓 Stripe 後台查 PaymentIntent 也看得到歸屬。
  for (const [k, v] of [['email', who], ['points', String(pack.points)], ['pack', String(pack.points)]]) {
    form.set(`metadata[${k}]`, v);
    form.set(`payment_intent_data[metadata][${k}]`, v);
  }
  form.set('success_url', `${origin}/points/?paid=1&session_id={CHECKOUT_SESSION_ID}`);
  form.set('cancel_url', `${origin}/points/?cancelled=1`);

  // 先確保 webhook endpoint 存在（自動建、免人工貼 signing secret）。
  // ensure 失敗不擋付款：付款回站 confirm 備援仍可入帳，只記無 secret 的 log。
  try {
    await ensureWebhookEndpoint({ env, origin, fetchImpl });
  } catch (e) {
    console.error('stripe webhook ensure failed', e?.stripeStatus ?? '', e?.stripeCode ?? e?.message ?? '');
  }

  let res;
  try {
    res = await stripeApi(secret, '/v1/checkout/sessions',
      { method: 'POST', form, fetchImpl });
  } catch {
    const e = new Error('stripe_unreachable');
    e.code = 'stripe_error'; e.status = 502;
    throw e;
  }
  const data = res.data;
  if (!res.ok || !data?.url || !data?.id) {
    const e = new Error('stripe_error');
    e.code = 'stripe_error'; e.status = 502;
    e.stripeStatus = res.status;
    e.stripeCode = data?.error?.code || data?.error?.type || null;
    throw e;
  }
  return { ok: true, url: data.url, id: data.id };
}

// ---------------------------------------------------------------- 共用入帳
// webhook（回查 event 的 session）與 confirm（回查 session 本身）共用同一套
// 核對與冪等入帳，避免兩份邏輯漂移。冪等鍵 = session id：
// stripe_events.event_id 欄位與 point_ledger.ref 都存 session id，
// 誰先入帳誰贏，另一邊 duplicate，交叉呼叫也只入一次。
// 回 { status, body }。狀態碼原則：
//   metadata/金額不符 → 400（內容不可變，修好程式後 Stripe 重送可補入帳）
//   expectedEmail 不符（confirm 專用）→ 403 不入帳
//   未付 → 200 ignored（webhook 不需重送；confirm 前端可稍後再試）
//   用戶不存在 → 200 credited:false + 紀錄 credited=0 留檔供對帳/補入帳
//   DB 錯誤 → 往外丟，handler 回 500 讓 Stripe 重送 / 前端重試
export async function creditCheckoutSession({ db, session, expectedEmail } = {}) {
  session = session ?? {};
  if (session.payment_status !== 'paid') {
    return { status: 200, body: { received: true, ignored: true, credited: false, reason: 'unpaid' } };
  }
  const sessionId = String(session.id ?? '');
  if (!/^cs_[A-Za-z0-9_]+$/.test(sessionId)) {
    return { status: 400, body: { received: false, error: 'bad_session' } };
  }
  const email = normEmail(session.metadata?.email);
  const pack = packForPoints(session.metadata?.points);
  const packMeta = session.metadata?.pack;
  if (!email || !pack || (packMeta != null && String(packMeta) !== String(pack.points))) {
    return { status: 400, body: { received: false, error: 'bad_metadata' } };
  }
  // client_reference_id 是我們建 session 時寫的，存在就必須與 metadata 一致
  if (session.client_reference_id && normEmail(session.client_reference_id) !== email) {
    return { status: 400, body: { received: false, error: 'bad_metadata' } };
  }
  if (session.mode && session.mode !== 'payment') {
    return { status: 400, body: { received: false, error: 'bad_metadata' } };
  }
  // 金額核對：實付總額必須正好等於該檔定價（防 metadata 被竄改成大檔小付）
  if (session.amount_total !== pack.cents ||
      (session.currency && String(session.currency).toLowerCase() !== 'usd')) {
    return { status: 400, body: { received: false, error: 'amount_mismatch' } };
  }
  // confirm 專用：付款 session 的歸屬必須是目前登入用戶，防拿別人的
  // session id 來幫自己/他人觸發入帳（入帳對象本來就是 metadata email，
  // 這裡再擋一層，讓回應不洩漏他人付款狀態）。
  if (expectedEmail && normEmail(expectedEmail) !== email) {
    return { status: 403, body: { received: false, credited: false, error: 'email_mismatch' } };
  }

  const balanceOf = async () => {
    const u = await db.prepare('SELECT points FROM users WHERE email=?').bind(email).first();
    return u ? u.points : null;
  };

  // 已入帳過（webhook 或 confirm 任一邊）→ duplicate，不重複加點
  const prior = await db.prepare(
    'SELECT credited FROM stripe_events WHERE event_id=?').bind(sessionId).first();
  if (prior && prior.credited === 1) {
    return { status: 200, body: { received: true, duplicate: true, credited: true,
      points: pack.points, balance: await balanceOf() } };
  }

  // 原子冪等入帳（D1 batch = 單一 transaction）：
  // 1) session 先落檔 credited=0（重送/交叉呼叫 OR IGNORE 不覆蓋）
  // 2) 只有紀錄仍 credited=0 才加點（用戶不存在 → 0 列）
  // 3) ledger 從 users 列產生，ref=session id，partial unique (kind,ref)
  //    + OR IGNORE 做第二道防重；balance_after 讀同 transaction 加點後餘額
  // 4) 只有 ledger 真的寫入才標 credited=1 —— 用戶不存在時留 credited=0，
  //    之後註冊了，webhook 重送或回站 confirm 即可補入帳（仍只入一次）。
  const now = Date.now();
  const results = await db.batch([
    db.prepare(
      'INSERT OR IGNORE INTO stripe_events(event_id, email, points, credited, created) VALUES (?,?,?,0,?)'
    ).bind(sessionId, email, pack.points, now),
    db.prepare(
      `UPDATE users SET points = points + ?
       WHERE email = ?
         AND EXISTS (SELECT 1 FROM stripe_events WHERE event_id = ? AND credited = 0)`
    ).bind(pack.points, email, sessionId),
    db.prepare(
      `INSERT OR IGNORE INTO point_ledger(email, delta, balance_after, kind, ref, created)
       SELECT u.email, ?, u.points, 'stripe_purchase', ?, ?
       FROM users u
       WHERE u.email = ?
         AND EXISTS (SELECT 1 FROM stripe_events WHERE event_id = ? AND credited = 0)`
    ).bind(pack.points, sessionId, now, email, sessionId),
    db.prepare(
      `UPDATE stripe_events SET credited = 1
       WHERE event_id = ? AND credited = 0
         AND EXISTS (SELECT 1 FROM point_ledger WHERE kind = 'stripe_purchase' AND ref = ?)`
    ).bind(sessionId, sessionId),
  ]);

  if (results?.[3]?.meta?.changes === 1) {
    return { status: 200, body: { received: true, credited: true, duplicate: false,
      points: pack.points, balance: await balanceOf() } };
  }
  // 本次沒完成：分辨「並發另一邊已入帳」與「用戶不存在」。
  const after = await db.prepare(
    'SELECT credited FROM stripe_events WHERE event_id=?').bind(sessionId).first();
  if (after && after.credited === 1) {
    return { status: 200, body: { received: true, duplicate: true, credited: true,
      points: pack.points, balance: await balanceOf() } };
  }
  const user = await db.prepare('SELECT email FROM users WHERE email=?').bind(email).first();
  if (!user) {
    return { status: 200, body: { received: true, credited: false, reason: 'user_not_found', points: pack.points } };
  }
  // 用戶存在卻沒入帳也沒被標記：不該發生，回 500 讓對方重送/重試
  return { status: 500, body: { received: false, error: 'credit_failed' } };
}

// ---------------------------------------------------------------- Webhook 入帳
// 免 signing secret：body 只是不可信提示，只取 event id 向 Stripe API
// 回查真事件（GET /v1/events/{id}），以回查結果核對入帳。
// 偽造 id / Stripe 404 → 400 不入帳；回查網路/5xx → 502 讓 Stripe 重送；
// 非 checkout.session.completed / 未付 → 200 ignored。
// 相容舊路徑：env 有 whsec 且通知帶簽名且驗證通過 → 直接用 body 事件；
// 簽名不過但有 secret key → 改走 API 回查（回查結果才是真相）；
// 只有 whsec、沒 secret key 且簽名不過 → 400 invalid_signature（舊行為）。
export async function processStripeWebhook(
  { db, rawBody, signatureHeader, secret, stripeSecretKey, fetchImpl, nowSec } = {}) {
  let hint;
  try {
    hint = JSON.parse(typeof rawBody === 'string' ? rawBody : new TextDecoder().decode(rawBody));
  } catch {
    return { status: 400, body: { error: 'bad_json' } };
  }

  // 舊簽名路徑（可選相容）：驗證通過才信任 body。
  if (secret && signatureHeader &&
      await verifyStripeSignature(rawBody, signatureHeader, secret, nowSec)) {
    if (hint?.type !== 'checkout.session.completed') {
      return { status: 200, body: { received: true, ignored: true, credited: false } };
    }
    return creditCheckoutSession({ db, session: hint.data?.object ?? {} });
  }
  if (!stripeSecretKey) {
    if (!secret) return { status: 503, body: { error: 'stripe_not_configured' } };
    return { status: 400, body: { error: 'invalid_signature' } };
  }

  const eventId = String(hint?.id ?? '');
  if (!/^evt_[A-Za-z0-9_]+$/.test(eventId)) {
    return { status: 400, body: { received: false, error: 'bad_event' } };
  }
  let res;
  try {
    res = await stripeApi(stripeSecretKey, `/v1/events/${encodeURIComponent(eventId)}`,
      { fetchImpl });
  } catch {
    return { status: 502, body: { received: false, error: 'stripe_unreachable' } };
  }
  if (!res.ok) {
    // 偽造/不存在的 event id（404 等 4xx）→ 400 不入帳、不必重送；
    // Stripe 5xx → 502 讓它重送，冪等設計保證不重複入帳。
    if (res.status >= 500) {
      return { status: 502, body: { received: false, error: 'stripe_unreachable' } };
    }
    return { status: 400, body: { received: false, error: 'event_not_found' } };
  }
  const event = res.data;
  if (!event || event.id !== eventId) {
    return { status: 400, body: { received: false, error: 'event_not_found' } };
  }
  if (event.type !== 'checkout.session.completed') {
    return { status: 200, body: { received: true, ignored: true, credited: false } };
  }
  return creditCheckoutSession({ db, session: event.data?.object ?? {} });
}

// ---------------------------------------------------------------- 回站 confirm 備援
// 付款回 points 頁時前端帶 session_id 來：向 Stripe 回查真 session，
// 核對 paid + metadata email = 登入用戶 + 白名單金額，冪等入帳
// （與 webhook 共用 session id 冪等鍵，誰先誰贏、只入一次）。
export async function confirmCheckoutSession(
  { db, env, sessionId, email, fetchImpl } = {}) {
  const secret = env?.STRIPE_SECRET_KEY;
  if (!secret) return { status: 503, body: { ok: false, error: 'stripe_not_configured' } };
  const id = String(sessionId ?? '').trim();
  if (!/^cs_[A-Za-z0-9_]+$/.test(id)) {
    return { status: 400, body: { ok: false, error: 'bad_session' } };
  }
  let res;
  try {
    res = await stripeApi(secret, `/v1/checkout/sessions/${encodeURIComponent(id)}`,
      { fetchImpl });
  } catch {
    return { status: 502, body: { ok: false, error: 'stripe_unreachable' } };
  }
  if (!res.ok) {
    if (res.status === 404) {
      return { status: 404, body: { ok: false, error: 'session_not_found' } };
    }
    if (res.status >= 500) {
      return { status: 502, body: { ok: false, error: 'stripe_unreachable' } };
    }
    return { status: 400, body: { ok: false, error: 'session_not_found' } };
  }
  if (!res.data || res.data.id !== id) {
    return { status: 400, body: { ok: false, error: 'session_not_found' } };
  }
  const { status, body } = await creditCheckoutSession(
    { db, session: res.data, expectedEmail: email });
  return { status, body: { ok: status < 400, ...body } };
}
